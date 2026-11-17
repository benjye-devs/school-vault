'use client';

import { useEffect } from 'react';

/**
 * Register the service worker that makes the app installable and provides the
 * offline page.
 *
 * Development is deliberately excluded: a worker would serve cached build
 * output across hot reloads and make local changes appear to vanish.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
        console.error('[classvault] service worker registration failed', error);
      });
    };

    if (document.readyState === 'complete') {
      register();
      return;
    }

    window.addEventListener('load', register, { once: true });
    return () => window.removeEventListener('load', register);
  }, []);

  return null;
}
