import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';

export interface RemotePairParams {
  sessionId: string;
  ownerId: string;
  pairSecret: string;
  shopName: string;
}

export interface RemoteScannerSessionInfo extends RemotePairParams {
  pairUrl: string;
  createdAtMs?: number;
}

export type RemotePushResult =
  | { ok: true }
  | { ok: false; reason: 'session_closed' | 'network_error'; message: string };

const VALID_TOKEN_REGEX = /^[a-zA-Z0-9_-]+$/;
const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

const PC_SESSION_STORAGE_PREFIX = 'al_makka_pc_scanner_session_v1_';
const PHONE_PAIR_STORAGE_KEY = 'al_makka_phone_scanner_pair_v1';
const SESSION_MAX_AGE_MS = 46 * 60 * 60 * 1000; // Matches 48h Firestore rule window with 2h safety margin

export function generateRandomToken(length: number): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  }
  return out;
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

function formatRemoteSessionError(err: unknown): Error {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  if (code === 'permission-denied') {
    return new Error(
      'Permission denied creating pairing session. Ensure your shop profile is loaded and account email is verified, then tap Retry QR.'
    );
  }
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return new Error('Network unavailable while reaching Firebase. Check internet and tap Retry QR.');
  }
  if (err instanceof Error && err.message.trim()) {
    return err;
  }
  return new Error('Could not generate mobile pairing QR. Check internet connection and tap Retry QR.');
}

export function buildPairUrl(params: RemotePairParams): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://al-makka-battery.app';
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
    return {
      sessionId: parsed.sessionId,
      ownerId: parsed.ownerId,
      pairSecret: parsed.pairSecret,
      shopName: (parsed.shopName || 'Al Makka Battery').slice(0, 100),
      pairUrl: parsed.pairUrl || buildPairUrl(parsed),
      createdAtMs,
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
  const trimmedOwnerId = (ownerId || '').trim();
  if (!trimmedOwnerId) {
    throw new Error('Account session is not ready yet. Please wait a moment and tap Retry QR.');
  }

  const sessionId = `rs_${generateRandomToken(20)}`;
  const pairSecret = generateRandomToken(32);
  const cleanShopName = (shopName || 'Al Makka Battery').trim().slice(0, 100) || 'Al Makka Battery';

  try {
    await withTimeout(
      setDoc(doc(db, 'remoteScanners', sessionId), {
        ownerId: trimmedOwnerId,
        shopName: cleanShopName,
        pairSecret,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
      REMOTE_SESSION_TIMEOUT_MS,
      'Pairing request timed out (12s). Check internet connection and tap Retry QR.'
    );
  } catch (err) {
    throw formatRemoteSessionError(err);
  }

  const params: RemotePairParams = {
    sessionId,
    ownerId: trimmedOwnerId,
    pairSecret,
    shopName: cleanShopName,
  };

  const session: RemoteScannerSessionInfo = {
    ...params,
    pairUrl: buildPairUrl(params),
    createdAtMs: Date.now(),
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
  try {
    const snap = await getDoc(doc(db, 'remoteScanners', sessionId));
    if (!snap.exists()) return 'closed';
    const data = snap.data() as { status?: string };
    return data.status === 'active' ? 'active' : 'closed';
  } catch (err) {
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

        // Clean up processed event in the background to keep the session fast & clean
        void deleteDoc(change.doc.ref).catch(() => {
          // Non-fatal cleanup error
        });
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

/**
 * Mobile phone pushes a connection ping or scanned bill QR code to the paired PC session.
 * Automatically retries transient wake-up network errors so switching apps on mobile never breaks scanning.
 */
export async function pushRemoteScanEvent(
  params: RemotePairParams,
  eventType: 'connect' | 'scan',
  scanCode: string
): Promise<RemotePushResult> {
  const deviceLabel = detectMobileDeviceLabel().slice(0, 60);
  const safeCode = scanCode.trim().slice(0, 600);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const scanId = `ev_${Date.now()}_${generateRandomToken(8)}`;
    try {
      await setDoc(doc(db, 'remoteScanners', params.sessionId, 'scans', scanId), {
        ownerId: params.ownerId,
        pairSecret: params.pairSecret,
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
