import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
  type Firestore,
  type FirestoreSettings,
  waitForPendingWrites,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const configuredDatabaseId = (
  firebaseConfig as { firestoreDatabaseId?: string }
).firestoreDatabaseId?.trim();

export const PRIMARY_FIRESTORE_DATABASE_ID = configuredDatabaseId || '(default)';
export const LEGACY_FIRESTORE_DATABASE_ID =
  PRIMARY_FIRESTORE_DATABASE_ID === '(default)'
    ? 'ai-studio-allmakkah-e740ef1e-f1ea-4d0d-a01f-ba8330a7ec04'
    : '(default)';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

function createFirestoreClientForDatabase(databaseId?: string): Firestore {
  const normalizedId = databaseId && databaseId !== '(default)' ? databaseId : undefined;

  // Use native XHR transport (useFetchStreams: false) + auto long-polling + persistent multi-tab cache.
  // Disabling Fetch streams prevents @firebase/webchannel-wrapper from throwing unhandled
  // "AbortError: signal is aborted without reason" when closing or recycling channels.
  try {
    const persistentSettings = {
      experimentalAutoDetectLongPolling: true,
      useFetchStreams: false,
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    } as FirestoreSettings;
    return normalizedId
      ? initializeFirestore(app, persistentSettings, normalizedId)
      : initializeFirestore(app, persistentSettings);
  } catch {
    try {
      const memorySettings = {
        experimentalAutoDetectLongPolling: true,
        useFetchStreams: false,
        localCache: memoryLocalCache(),
      } as FirestoreSettings;
      return normalizedId
        ? initializeFirestore(app, memorySettings, normalizedId)
        : initializeFirestore(app, memorySettings);
    } catch {
      return normalizedId ? getFirestore(app, normalizedId) : getFirestore(app);
    }
  }
}

export const db = createFirestoreClientForDatabase(PRIMARY_FIRESTORE_DATABASE_ID);

let secondaryDbInstance: Firestore | null = null;
export function getSecondaryFirestoreDb(): Firestore | null {
  if (!LEGACY_FIRESTORE_DATABASE_ID || LEGACY_FIRESTORE_DATABASE_ID === PRIMARY_FIRESTORE_DATABASE_ID) {
    return null;
  }
  if (!secondaryDbInstance) {
    try {
      secondaryDbInstance = createFirestoreClientForDatabase(LEGACY_FIRESTORE_DATABASE_ID);
      // Legacy DB (e.g. `(default)`) may not exist on cloud server; force cache-only offline mode
      // so SDK reads persisted IndexedDB records & pending mutations immediately without server rejection.
      void disableNetwork(secondaryDbInstance).catch(() => {});
    } catch {
      return null;
    }
  }
  return secondaryDbInstance;
}
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function reconnectFirestoreNetwork(): Promise<void> {
  await enableNetwork(db);
}

export async function flushPendingFirestoreWrites(timeoutMs = 5000): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error(`Firestore writes did not flush within ${timeoutMs}ms.`)),
      timeoutMs
    );
  });
  try {
    await Promise.race([waitForPendingWrites(db), timeout]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

export async function purgeFirestoreLocalCache(): Promise<void> {
  await terminate(db);
  await clearIndexedDbPersistence(db);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      // Retry once after brief warm-up delay in case long-polling handshake is still initializing
      await new Promise((resolve) => setTimeout(resolve, 1800));
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (retryError) {
        if (
          retryError instanceof Error &&
          retryError.message.includes('the client is offline')
        ) {
          console.warn(
            'Firestore server unreachable right now; continuing with local cache until connection recovers.'
          );
        }
      }
    }
  }
}

void testConnection();
