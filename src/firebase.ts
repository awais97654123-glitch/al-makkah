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

function createFirestoreClientForDatabase(
  databaseId?: string,
  preferPersistentCache = false
): Firestore {
  const normalizedId = databaseId && databaseId !== '(default)' ? databaseId : undefined;

  // For the primary live POS client, prefer memoryLocalCache() to prevent the known
  // Firebase JS SDK 13.x persistentMultipleTabManager WatchChangeAggregator assertion
  // bug (ID: ca9 / ID: b815, targetId drift). Instant startup & offline continuity are
  // handled by our dedicated warm cache, rolling recovery snapshots, and local Khata store.
  if (preferPersistentCache) {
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
      // Fall through to memory cache
    }
  }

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

export const db = createFirestoreClientForDatabase(PRIMARY_FIRESTORE_DATABASE_ID, false);

let secondaryDbInstance: Firestore | null = null;
export function getSecondaryFirestoreDb(): Firestore | null {
  if (!LEGACY_FIRESTORE_DATABASE_ID || LEGACY_FIRESTORE_DATABASE_ID === PRIMARY_FIRESTORE_DATABASE_ID) {
    return null;
  }
  if (!secondaryDbInstance) {
    try {
      // Keep persistent cache strictly on the offline legacy reader so older IndexedDB records
      // from (default) can still be merged safely without risking live Watch stream assertions.
      secondaryDbInstance = createFirestoreClientForDatabase(LEGACY_FIRESTORE_DATABASE_ID, true);
      void disableNetwork(secondaryDbInstance).catch(() => {});
    } catch {
      return null;
    }
  }
  return secondaryDbInstance;
}

const ASSERTION_RELOAD_KEY = 'al_makka_fs_assertion_reload_ts';

export function isFirestoreInternalAssertionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return (
    msg.includes('INTERNAL ASSERTION FAILED') ||
    (msg.includes('Unexpected state') && (msg.includes('ca9') || msg.includes('b815')))
  );
}

/**
 * Once Firestore hits internal assertion ID ca9/b815, its AsyncQueue stays permanently poisoned
 * until the page reloads. Perform at most one silent reload per 60 seconds to self-heal.
 */
export function recoverFromFirestoreAssertion(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const now = Date.now();
    const lastTs = Number(window.sessionStorage.getItem(ASSERTION_RELOAD_KEY) || '0');
    if (lastTs > 0 && now - lastTs < 60_000) {
      return false;
    }
    window.sessionStorage.setItem(ASSERTION_RELOAD_KEY, String(now));
    window.setTimeout(() => {
      window.location.reload();
    }, 150);
    return true;
  } catch {
    return false;
  }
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
  await terminate(db).catch(() => {});
  await clearIndexedDbPersistence(db).catch(() => {});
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

// Defer connectivity probe slightly so initial auth & onSnapshot targets do not contend
if (typeof window !== 'undefined') {
  window.setTimeout(() => {
    void testConnection();
  }, 2500);
}
