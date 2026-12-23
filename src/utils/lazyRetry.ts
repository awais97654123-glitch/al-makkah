import { lazy, type ComponentType } from 'react';

const CHUNK_RELOAD_TS_KEY = 'al_makka_chunk_reload_ts';
const CHUNK_RELOAD_ONCE_KEY = 'al_makka_chunk_reloaded_once';
const CHUNK_RELOAD_COOLDOWN_MS = 300_000;

async function clearStaleCachesAndReload(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.update().catch(() => undefined)));
    }
  } catch {
    // Ignore cache/service-worker cleanup failures before reloading
  } finally {
    window.location.reload();
  }
}

export function recoverFromChunkLoadError(event?: Event): boolean {
  const now = Date.now();
  try {
    if (sessionStorage.getItem(CHUNK_RELOAD_ONCE_KEY) === '1') {
      return false;
    }
    const lastAttempt = Number(sessionStorage.getItem(CHUNK_RELOAD_TS_KEY) || '0');
    if (Number.isFinite(lastAttempt) && now - lastAttempt < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    sessionStorage.setItem(CHUNK_RELOAD_TS_KEY, String(now));
    sessionStorage.setItem(CHUNK_RELOAD_ONCE_KEY, '1');
  } catch {
    return false;
  }

  event?.preventDefault();
  void clearStaleCachesAndReload();
  return true;
}

function isDynamicImportError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk')
  );
}

/**
 * Retries transient import failures and reloads once per app entry when a deployment invalidates chunks.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstErr) {
      if (!isDynamicImportError(firstErr)) {
        throw firstErr;
      }

      // Brief retry in case Vite dev server or network briefly hiccuped
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        return await importer();
      } catch (secondErr) {
        if (recoverFromChunkLoadError()) {
          return new Promise<{ default: T }>(() => {
            // Hang promise while browser reloads
          });
        }
        throw secondErr;
      }
    }
  });
}
