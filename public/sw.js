/*
 * Service worker for SurvivalOS 巫师棋.
 *
 * Strategy, expressed as three rules:
 *
 *   1. Navigations are network-first. A deploy must be picked up on the next load, so
 *      the HTML never comes from cache while the network is healthy; the cached shell
 *      is the offline fallback.
 *   2. Hashed build assets are cache-first forever. `index-ABC123.js` can never change
 *      content, so a cached copy is always correct, and a new build simply asks for a
 *      different name.
 *   3. Everything else same-origin (icons, the 16 MB of GLB/Stockfish data) is
 *      stale-while-revalidate: serve the cached copy, refresh it in the background.
 *
 * Bump CACHE_VERSION when the *shell* changes in a way the hashes do not capture
 * (this file, the manifest, icons). Old caches are deleted on activate.
 */
const CACHE_VERSION = 'v4';
const SHELL_CACHE = `wizard-shell-${CACHE_VERSION}`;
const ASSET_CACHE = `wizard-assets-${CACHE_VERSION}`;

// Replaced at build time with the shell plus every hashed JS/CSS asset (vite.config.ts).
// The fallback keeps vite dev working, where no build has run.
const PRECACHE = "__PRECACHE__";

const SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/logo.svg',
  '/logo-mark.svg',
  '/icons/favicon-32.png',
  '/icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      // One unreachable URL must not fail the whole install.
      .then((cache) => Promise.allSettled((PRECACHE.length ? PRECACHE : SHELL_URLS).map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name !== SHELL_CACHE && name !== ASSET_CACHE)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache the API: reports and matches must be current.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {});
          return response;
        })
        .catch(async () => (await caches.match('/index.html', { ignoreVary: true })) ?? Response.error()),
    );
    return;
  }

  // Hashed Vite assets + large static 3D GLB & Stockfish binaries are cache-first
  // so mobile/iPad repeat visits never re-download ~11 MB over cellular/Wi-Fi.
  const isImmutableHeavyAsset =
    /\/assets\/.+-[A-Za-z0-9_-]{8}\.(js|css|woff2?)$/.test(url.pathname) ||
    url.pathname.startsWith('/assets/glb/') ||
    url.pathname.startsWith('/stockfish/');
  if (isImmutableHeavyAsset) {
    event.respondWith(
      caches.match(request, { ignoreVary: true }).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return response;
          }),
      ),
    );
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreVary: true }).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          return response;
        })
        .catch(() => cached ?? Response.error());
      return cached ?? network;
    }),
  );
});

/*
 * Web Push: the weekly report is the one thing worth interrupting someone for.
 */
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'SurvivalOS 巫师棋';
  const options = {
    body: payload.body || '本周教练报告已生成',
    icon: '/icons/icon-192.png',
    badge: '/icons/favicon-32.png',
    tag: payload.tag || 'weekly-report',
    data: { url: payload.url || '/report' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/report', self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find((client) => client.url.startsWith(self.location.origin));
      if (existing) {
        await existing.focus();
        return existing.navigate ? existing.navigate(target) : undefined;
      }
      return self.clients.openWindow(target);
    })(),
  );
});
