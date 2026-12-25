import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { recoverFromChunkLoadError } from './utils/lazyRetry';

window.addEventListener('vite:preloadError', (event) => {
  recoverFromChunkLoadError(event);
});

// Register PWA service worker with active update checks on mobile/desktop resume
// so installed standalone PWAs never remain stuck on staleJS bundles.
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      const checkUpdate = () => {
        if (document.visibilityState === 'visible' && navigator.onLine !== false) {
          void registration.update().catch(() => {
            // Ignore transient offline update checks
          });
        }
      };
      // Check on resume & reconnect so mobile PWA picks up fixes promptly
      document.addEventListener('visibilitychange', checkUpdate);
      window.addEventListener('online', checkUpdate);
      window.setInterval(checkUpdate, 5 * 60 * 1000);
    },
    onRegisterError(error) {
      console.warn('PWA service worker registration skipped:', error);
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
