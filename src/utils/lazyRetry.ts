import { lazy, type ComponentType } from 'react';

const CHUNK_RELOAD_KEY = 'al_makka_chunk_reload_at';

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
 * Wraps React.lazy dynamic imports with automatic retry (for transient dev/network blips)
 * and a safe single-shot page reload fallback if a newly deployed bundle invalidated old chunk hashes.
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
        // Guard against infinite reload loops (max 1 automatic reload per 15 seconds)
        try {
          const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
          if (Date.now() - lastReload > 15_000) {
            sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
            window.location.reload();
            return new Promise<{ default: T }>(() => {
              // Hang promise while browser reloads
            });
          }
        } catch {
          // Ignore sessionStorage restrictions
        }
        throw secondErr;
      }
    }
  });
}
