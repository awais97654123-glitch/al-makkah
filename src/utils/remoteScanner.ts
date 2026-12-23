import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  isFirestoreInternalAssertionError,
  PRIMARY_FIRESTORE_DATABASE_ID,
  recoverFromFirestoreAssertion,
} from '../firebase';

export interface RemotePairParams {
  sessionId: string;
  ownerId: string;
  pairSecret: string;
  shopName: string;
}

export interface RemoteScannerSessionInfo extends RemotePairParams {
  pairUrl: string;
  createdAtMs?: number;
  claimExpiresAtMs?: number;
}

export type RemotePushResult =
  | { ok: true }
  | { ok: false; reason: 'session_closed' | 'network_error'; message: string };

const VALID_TOKEN_REGEX = /^[a-zA-Z0-9_-]+$/;
const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

const PC_SESSION_STORAGE_PREFIX = 'al_makka_pc_scanner_session_v1_';
const PHONE_PAIR_STORAGE_KEY = 'al_makka_phone_scanner_pair_v1';
const PHONE_DEVICE_STORAGE_PREFIX = 'al_makka_phone_scanner_device_v1_';
const SESSION_MAX_AGE_MS = 46 * 60 * 60 * 1000; // Matches 48h Firestore rule window with 2h safety margin
const PAIR_CLAIM_WINDOW_MS = 5 * 60 * 1000;
const PUBLIC_PAIRING_ORIGIN = 'https://al-makkah-pos.vercel.app';

export function generateRandomToken(length: number): string {
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error('Secure pairing is not supported by this browser. Open the HTTPS app in a current browser.');
  }
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  }
  return out;
}

async function hashPairSecret(pairSecret: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure pairing requires HTTPS and Web Crypto support.');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pairSecret));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function getOrCreatePhoneScannerDeviceId(sessionId: string): string {
  const storageKey = `${PHONE_DEVICE_STORAGE_PREFIX}${sessionId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored && /^[a-zA-Z0-9_-]{24,64}$/.test(stored)) return stored;
    const generated = generateRandomToken(32);
    localStorage.setItem(storageKey, generated);
    return generated;
  } catch {
    return generateRandomToken(32);
  }
}

export function detectMobileDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Mobile Camera';
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone Camera';
  if (/iPad/i.test(ua)) return 'iPad Camera';
  if (/Samsung|SM-/i.test(ua)) return 'Samsung Phone';
  if (/Android/i.test(ua)) return 'Android Phone';
  return 'Mobile Camera';
}

const REMOTE_SESSION_TIMEOUT_MS = 12_000;

async function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function getFirebaseErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code || '').toLowerCase()
    : '';
}

function formatRemoteSessionError(err: unknown): Error {
  const code = getFirebaseErrorCode(err);
  const raw = err instanceof Error ? err.message : String(err || '');
  if (isFirestoreInternalAssertionError(err)) {
    const reloading = recoverFromFirestoreAssertion();
    return new Error(
      reloading
        ? 'Cloud connection reset ho raha hai — page refresh ke baad QR dubara open karein.'
        : 'Cloud connection refresh required. Page ko ek dafa reload karein, phir QR code banayein.'
    );
  }
  if (/database.*not found/i.test(raw)) {
    return new Error(
      `Firebase Firestore database "${PRIMARY_FIRESTORE_DATABASE_ID}" is not initialized or unreachable. Verify Firestore setup in Firebase Console, then tap Retry QR.`
    );
  }
  if (code.includes('permission-denied') || /missing or insufficient permissions/i.test(raw)) {
    return new Error(
      'Permission denied creating pairing session. Ensure your shop profile is loaded and account email is verified, then tap Retry QR.'
    );
  }
  if (code.includes('unavailable') || code.includes('deadline-exceeded')) {
    return new Error('Network unavailable while reaching Firebase. Check internet and tap Retry QR.');
  }
  if (raw.trim()) {
    return err instanceof Error ? err : new Error(raw);
  }
  return new Error('Could not generate mobile pairing QR. Check internet connection and tap Retry QR.');
}

async function ensureRemoteOwnerProfileExists(uid: string, cleanShopName: string): Promise<void> {
  const profileRef = doc(db, 'shops', uid);
  try {
    const snap = await withTimeout(
      getDocFromServer(profileRef),
      6000,
      'Timed out verifying shop profile.'
    );
    if (snap.exists()) return;
  } catch {
    // Attempt creating default shop profile if missing or server probe failed
  }

  const activeUser = auth.currentUser;
  const email = (activeUser?.email || 'owner@almakkabattery.com').trim().slice(0, 120);
  const username = (activeUser?.displayName || 'Shop Owner').trim().slice(0, 60) || 'Shop Owner';
  await withTimeout(
    setDoc(profileRef, {
      ownerId: uid,
      shopName: cleanShopName,
      username,
      email: email.length >= 3 ? email : 'owner@almakkabattery.com',
      phone: '',
      address: '',
      currency: 'Rs.',
      receiptFooter:
        'We have no other branch. New and second-hand battery & solar system repair work is done satisfactorily. Solar system installation is available.',
      defaultTehzabRatePerLiter: 120,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
    REMOTE_SESSION_TIMEOUT_MS,
    'Timed out initializing shop profile.'
  );
}

export function buildPairUrl(params: RemotePairParams): string {
  const isLocalHost =
    typeof window !== 'undefined' &&
    /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(window.location.hostname);
  const origin =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    !isLocalHost
      ? window.location.origin
      : PUBLIC_PAIRING_ORIGIN;
  const qs = new URLSearchParams({
    pair: params.sessionId,
    o: params.ownerId,
    k: params.pairSecret,
    s: params.shopName.slice(0, 80),
  });
  return `${origin}/?${qs.toString()}`;
}

export function isValidPairParams<T extends Partial<RemotePairParams>>(
  p: T | null | undefined
): p is T & RemotePairParams {
  if (!p || typeof p !== 'object') return false;
  const { sessionId, ownerId, pairSecret } = p;
  if (
    !sessionId ||
    typeof sessionId !== 'string' ||
    sessionId.length < 8 ||
    sessionId.length > 128 ||
    !VALID_TOKEN_REGEX.test(sessionId)
  ) {
    return false;
  }
  if (
    !ownerId ||
    typeof ownerId !== 'string' ||
    ownerId.length > 128 ||
    !VALID_TOKEN_REGEX.test(ownerId)
  ) {
    return false;
  }
  if (
    !pairSecret ||
    typeof pairSecret !== 'string' ||
    pairSecret.length < 24 ||
    pairSecret.length > 64 ||
    !VALID_TOKEN_REGEX.test(pairSecret)
  ) {
    return false;
  }
  return true;
}

export function parsePairParamsFromUrl(search: string): RemotePairParams | null {
  try {
    const qs = new URLSearchParams(search);
    const sessionId = (qs.get('pair') || '').trim();
    const ownerId = (qs.get('o') || '').trim();
    const pairSecret = (qs.get('k') || '').trim();
    const shopName = (qs.get('s') || 'Al Makka Battery').trim().slice(0, 100);

    const candidate: RemotePairParams = {
      sessionId,
      ownerId,
      pairSecret,
      shopName: shopName || 'Al Makka Battery',
    };
    return isValidPairParams(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

// =========================================================================
// Persistent Session Storage (Survives App Switches, Refreshes & Sleep!)
// =========================================================================

function pcSessionKey(ownerId: string): string {
  return `${PC_SESSION_STORAGE_PREFIX}${ownerId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

export function saveActivePcScannerSession(session: RemoteScannerSessionInfo): void {
  try {
    const record: RemoteScannerSessionInfo = {
      ...session,
      createdAtMs: session.createdAtMs ?? Date.now(),
    };
    localStorage.setItem(pcSessionKey(session.ownerId), JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActivePcScannerSession(ownerId: string): RemoteScannerSessionInfo | null {
  if (!ownerId) return null;
  try {
    const raw = localStorage.getItem(pcSessionKey(ownerId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RemoteScannerSessionInfo>;
    if (!isValidPairParams(parsed) || parsed.ownerId !== ownerId) {
      localStorage.removeItem(pcSessionKey(ownerId));
      return null;
    }
    const createdAtMs = typeof parsed.createdAtMs === 'number' ? parsed.createdAtMs : Date.now();
    if (Date.now() - createdAtMs > SESSION_MAX_AGE_MS) {
      localStorage.removeItem(pcSessionKey(ownerId));
      return null;
    }
    const claimExpiresAtMs =
      typeof parsed.claimExpiresAtMs === 'number'
        ? parsed.claimExpiresAtMs
        : createdAtMs + PAIR_CLAIM_WINDOW_MS;
    return {
      sessionId: parsed.sessionId,
      ownerId: parsed.ownerId,
      pairSecret: parsed.pairSecret,
      shopName: (parsed.shopName || 'Al Makka Battery').slice(0, 100),
      pairUrl: buildPairUrl(parsed),
      createdAtMs,
      claimExpiresAtMs,
    };
  } catch {
    return null;
  }
}

export function clearActivePcScannerSession(ownerId: string): void {
  if (!ownerId) return;
  try {
    localStorage.removeItem(pcSessionKey(ownerId));
  } catch {
    // Ignore storage errors
  }
}

export function savePhonePairParams(params: RemotePairParams): void {
  try {
    localStorage.setItem(
      PHONE_PAIR_STORAGE_KEY,
      JSON.stringify({
        ...params,
        savedAtMs: Date.now(),
      })
    );
  } catch {
    // Ignore storage errors
  }
}

export function loadPhonePairParams(): RemotePairParams | null {
  try {
    const raw = localStorage.getItem(PHONE_PAIR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RemotePairParams> & { savedAtMs?: number };
    if (!isValidPairParams(parsed)) {
      localStorage.removeItem(PHONE_PAIR_STORAGE_KEY);
      return null;
    }
    if (typeof parsed.savedAtMs === 'number' && Date.now() - parsed.savedAtMs > SESSION_MAX_AGE_MS) {
      localStorage.removeItem(PHONE_PAIR_STORAGE_KEY);
      return null;
    }
    return {
      sessionId: parsed.sessionId,
      ownerId: parsed.ownerId,
      pairSecret: parsed.pairSecret,
      shopName: (parsed.shopName || 'Al Makka Battery').slice(0, 100),
    };
  } catch {
    return null;
  }
}

export function clearPhonePairParams(): void {
  try {
    localStorage.removeItem(PHONE_PAIR_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function playScannerBeep(pitch = 1240): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, ctx.currentTime);
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.13);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.13);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 220);
  } catch {
    // Ignore browser audio autoplay restrictions
  }
}

/**
 * PC creates a persistent active pairing session in Firestore and saves it in localStorage
 * so the phone stays connected all day until the user explicitly clicks Disconnect on PC.
 */
export async function createRemoteScannerSession(
  ownerId: string,
  shopName: string
): Promise<RemoteScannerSessionInfo> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are offline. Connect to the internet and tap Retry QR.');
  }

  if (!auth.currentUser) {
    await withTimeout(
      auth.authStateReady(),
      5000,
      'Authentication took too long. Refresh the page or tap Retry QR.'
    );
  }
  const activeUser = auth.currentUser;
  if (!activeUser) {
    throw new Error('Please sign in first to pair a mobile camera.');
  }
  const effectiveOwnerId = activeUser.uid;
  if (ownerId && ownerId !== effectiveOwnerId) {
    throw new Error('Pairing owner does not match the currently signed-in shop account.');
  }
  if (!activeUser.emailVerified) {
    throw new Error('Please verify your email address before pairing a mobile camera.');
  }

  const sessionId = `rs_${generateRandomToken(20)}`;
  const pairSecret = generateRandomToken(32);
  const pairTokenHash = await hashPairSecret(pairSecret);
  const claimExpiresAt = Timestamp.fromMillis(Date.now() + PAIR_CLAIM_WINDOW_MS);
  const cleanShopName = (shopName || 'Al Makka Battery').trim().slice(0, 100) || 'Al Makka Battery';

  const writeSession = () =>
    withTimeout(
      setDoc(doc(db, 'remoteScanners', sessionId), {
        ownerId: effectiveOwnerId,
        shopName: cleanShopName,
        pairTokenHash,
        claimDeviceId: '',
        claimProof: '',
        claimExpiresAt,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
      REMOTE_SESSION_TIMEOUT_MS,
      'Pairing request timed out (12s). Check internet connection and tap Retry QR.'
    );

  try {
    await writeSession();
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (code.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
      try {
        await ensureRemoteOwnerProfileExists(effectiveOwnerId, cleanShopName);
        await writeSession();
      } catch (retryErr) {
        throw formatRemoteSessionError(retryErr);
      }
    } else {
      throw formatRemoteSessionError(err);
    }
  }

  const params: RemotePairParams = {
    sessionId,
    ownerId: effectiveOwnerId,
    pairSecret,
    shopName: cleanShopName,
  };

  const session: RemoteScannerSessionInfo = {
    ...params,
    pairUrl: buildPairUrl(params),
    createdAtMs: Date.now(),
    claimExpiresAtMs: claimExpiresAt.toMillis(),
  };

  saveActivePcScannerSession(session);
  return session;
}

/**
 * Verifies whether a persisted PC session is still active in Firestore.
 * Returns 'active', 'closed', or 'offline' (when network is temporarily unavailable).
 */
export async function checkRemoteScannerSessionStatus(
  sessionId: string
): Promise<'active' | 'closed' | 'offline'> {
  const sessionRef = doc(db, 'remoteScanners', sessionId);
  try {
    const snap = await withTimeout(
      getDoc(sessionRef),
      6000,
      'Timed out checking session status.'
    );
    if (!snap.exists()) return 'closed';
    const data = snap.data() as {
      status?: string;
      claimDeviceId?: string;
      claimExpiresAt?: Timestamp;
      pairTokenHash?: string;
      createdAt?: Timestamp;
    };
    if (
      data.status !== 'active' ||
      !data.pairTokenHash ||
      !data.claimExpiresAt ||
      !data.createdAt ||
      Date.now() - data.createdAt.toMillis() > SESSION_MAX_AGE_MS
    ) {
      try {
        await deleteDoc(sessionRef);
      } catch (cleanupError) {
        console.warn('Could not remove an expired mobile pairing session.', cleanupError);
      }
      return 'closed';
    }
    if (
      !data.claimDeviceId &&
      data.claimExpiresAt &&
      data.claimExpiresAt.toMillis() <= Date.now()
    ) {
      try {
        await deleteDoc(sessionRef);
      } catch (cleanupError) {
        console.warn('Could not remove an expired mobile pairing session.', cleanupError);
      }
      return 'closed';
    }
    return 'active';
  } catch (err) {
    if (isFirestoreInternalAssertionError(err)) {
      return 'offline';
    }
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('denied')) {
      return 'closed';
    }
    return 'offline';
  }
}

/**
 * PC closes the active pairing session so the previous Pairing QR code can no longer push scans.
 */
export async function closeRemoteScannerSession(
  sessionId: string,
  ownerId?: string
): Promise<void> {
  if (ownerId) {
    clearActivePcScannerSession(ownerId);
  }
  try {
    await updateDoc(doc(db, 'remoteScanners', sessionId), {
      status: 'closed',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if already closed or deleted
  }
}

/**
 * PC subscribes in real time to both scan events pushed by the paired phone camera
 * and session status changes (so explicit disconnects propagate cleanly across tabs).
 */
export function subscribeToRemoteScans(
  sessionId: string,
  ownerId: string,
  callbacks: {
    onPhoneConnected: (deviceLabel: string) => void;
    onScan: (scanCode: string, deviceLabel: string) => void;
    onSessionClosed?: () => void;
    onError?: (err: unknown) => void;
  }
): () => void {
  const processedIds = new Set<string>();

  // Watch session document so if closed from another tab, listener stops cleanly
  const unsubSession = onSnapshot(
    doc(db, 'remoteScanners', sessionId),
    (snap) => {
      if (!snap.exists()) {
        callbacks.onSessionClosed?.();
        return;
      }
      const status = (snap.data() as { status?: string })?.status;
      if (status && status !== 'active') {
        callbacks.onSessionClosed?.();
      }
    },
    () => {
      // Ignore transient offline listener warnings; stay connected until explicitly closed
    }
  );

  const q = query(
    collection(db, 'remoteScanners', sessionId, 'scans'),
    where('ownerId', '==', ownerId)
  );

  const unsubScans = onSnapshot(
    q,
    (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type !== 'added') return;
        const id = change.doc.id;
        if (processedIds.has(id)) return;
        processedIds.add(id);

        const data = change.doc.data() as {
          eventType?: string;
          scanCode?: string;
          deviceLabel?: string;
        };

        const deviceLabel = (data.deviceLabel || 'Mobile Camera').trim();

        if (data.eventType === 'connect') {
          callbacks.onPhoneConnected(deviceLabel);
        } else if (data.eventType === 'scan' && data.scanCode) {
          playScannerBeep(1320);
          callbacks.onScan(data.scanCode, deviceLabel);
        }

        // Defer cleanup outside the active onSnapshot callback to avoid Firestore
        // watch-stream targetId assertion races (ID: ca9 / b815).
        window.setTimeout(() => {
          void deleteDoc(change.doc.ref).catch(() => {
            // Non-fatal cleanup error
          });
        }, 250);
      });
    },
    (error) => {
      callbacks.onError?.(error);
    }
  );

  return () => {
    unsubSession();
    unsubScans();
  };
}

export async function claimRemoteScannerSession(
  params: RemotePairParams,
  claimDeviceId: string
): Promise<RemotePushResult> {
  if (!/^[a-zA-Z0-9_-]{24,64}$/.test(claimDeviceId)) {
    return {
      ok: false,
      reason: 'session_closed',
      message: 'This phone could not create a secure pairing identity. Scan a new QR code.',
    };
  }
  try {
    const claimProof = await hashPairSecret(params.pairSecret);
    await updateDoc(doc(db, 'remoteScanners', params.sessionId), {
      claimDeviceId,
      claimProof,
      updatedAt: serverTimestamp(),
    });
    return { ok: true };
  } catch (error) {
    const code = getFirebaseErrorCode(error);
    const message = error instanceof Error ? error.message.toLowerCase() : '';
    if (code.includes('permission-denied') || message.includes('missing or insufficient permissions')) {
      return {
        ok: false,
        reason: 'session_closed',
        message: 'Pairing expired or this QR is already claimed by another phone. Generate a fresh QR on the PC.',
      };
    }
    return {
      ok: false,
      reason: 'network_error',
      message: 'Could not pair with the PC. Check the phone internet connection and retry.',
    };
  }
}

/**
 * Mobile phone pushes a connection ping or scanned bill QR code to the paired PC session.
 * Automatically retries transient wake-up network errors so switching apps on mobile never breaks scanning.
 */
export async function pushRemoteScanEvent(
  params: RemotePairParams,
  eventType: 'connect' | 'scan',
  scanCode: string,
  claimDeviceId: string
): Promise<RemotePushResult> {
  const deviceLabel = detectMobileDeviceLabel().slice(0, 60);
  const safeCode = scanCode.trim().slice(0, 600);
  if (!/^[a-zA-Z0-9_-]{24,64}$/.test(claimDeviceId)) {
    return {
      ok: false,
      reason: 'session_closed',
      message: 'This phone is not securely paired. Scan a fresh QR code.',
    };
  }
  let pairTokenHash: string;
  try {
    pairTokenHash = await hashPairSecret(params.pairSecret);
  } catch {
    return {
      ok: false,
      reason: 'network_error',
      message: 'Secure pairing is unavailable. Open the scanner through the HTTPS app in a current browser.',
    };
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const scanId = `ev_${Date.now()}_${generateRandomToken(8)}`;
    try {
      await setDoc(doc(db, 'remoteScanners', params.sessionId, 'scans', scanId), {
        ownerId: params.ownerId,
        pairTokenHash,
        claimDeviceId,
        eventType,
        scanCode: safeCode,
        deviceLabel,
        createdAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (error) {
      const code =
        typeof (error as { code?: unknown })?.code === 'string'
          ? ((error as { code: string }).code || '').toLowerCase()
          : '';
      const msg = error instanceof Error ? error.message.toLowerCase() : '';

      // Explicit permission-denied means PC disconnected or 48h session closed
      if (code.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
        return {
          ok: false,
          reason: 'session_closed',
          message: 'Disconnected from PC. Scan a fresh Pairing QR on your PC to reconnect.',
        };
      }

      // Transient network wake-up blip: brief backoff and retry
      if (attempt < 2) {
        await new Promise((resolve) => window.setTimeout(resolve, 450 * (attempt + 1)));
        continue;
      }

      return {
        ok: false,
        reason: 'network_error',
        message: 'Waiting for internet connection — will reconnect automatically.',
      };
    }
  }

  return {
    ok: false,
    reason: 'network_error',
    message: 'Could not reach PC right now. Check phone internet and scan again.',
  };
}
