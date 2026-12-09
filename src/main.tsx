import './trusted-types-init.js';
import '@/lib/zod-config';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import '@/styles/globals.css';
import 'virtual:docs-highlight.css';
import 'sonner/dist/styles.css';

import { initializeSharedArrayBufferSupport } from '@/lib/shared-buffer.ts';
import { installDesktopExternalLinks } from '@/lib/desktop-external-links';

if (import.meta.env.VITE_DESKTOP_PILOT === 'true') {
  installDesktopExternalLinks();
}

if (import.meta.env.VITE_MODE !== 'island' && import.meta.env.VITE_DESKTOP_PILOT !== 'true' && import.meta.env.PROD) {
  import('./config/pwa-registration').then(({ init }) => {
    init();
  });
}

// Initialize SharedArrayBuffer support check
initializeSharedArrayBufferSupport();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
