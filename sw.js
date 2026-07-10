// kith-kin service worker.
// Strategy:
//   - /api/* (incl. /api/photo): NEVER cached — always hit the network so data
//     and the auth session stay fresh.
//   - everything else (app shell, icon): cache-first with network fallback;
//     navigations fall back to the cached shell when offline.
const CACHE = 'kithkin-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // POST/PUT/DELETE pass straight through

  const url = new URL(req.url);

  // API + photos: network-only, never cached.
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) {
    return;
  }

  // Static assets & navigations: cache-first, then network, then offline shell.
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res && res.ok && url.origin === self.location.origin) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => {
          if (req.mode === 'navigate') return caches.match('/');
          return new Response('', { status: 504, statusText: 'Offline' });
        });
    })
  );
});
