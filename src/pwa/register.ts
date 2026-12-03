/**
 * Registers the service worker.
 *
 * Only in a production build: during `vite dev` the HTML is served by Vite, which has
 * no `/sw.js` and no hashed asset names, so a worker there would cache noise and make
 * hot reload confusing.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (!('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      // A failed registration must never break the app; it only costs offline support.
      console.warn('[pwa] service worker registration failed:', err);
    });
  });
}
