import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { recoverFromChunkLoadError } from './utils/lazyRetry';

window.addEventListener('vite:preloadError', (event) => {
  recoverFromChunkLoadError(event);
});

createRoot(document.getElementById('root')!).render(<App />);
