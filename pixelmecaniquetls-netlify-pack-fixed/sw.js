// Simple service worker for PixelMécanique (cache-first for static assets)
const CACHE_NAME = 'pixelmeca-v1';
const ASSETS = [
  '/', 
  '/index.html',
  '/horaires-zone.html',
  '/soutiens.html',
  '/logo.png',
  '/background_pixel_mecanique_dense.png',
  '/og-cover.png',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)).then(self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.map(k => k === CACHE_NAME ? null : caches.delete(k))))
    .then(self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Network-first for HTML pages to keep them fresh
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).then(resp => {
        const copy = resp.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        return resp;
      }).catch(() => caches.match(event.request))
    );
    return;
  }
  // Cache-first for others
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});