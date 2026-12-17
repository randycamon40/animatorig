const CACHE_VERSION = 'v2';
const CACHE_NAME = `animator-rig-${CACHE_VERSION}`;
const RUNTIME_CACHE = 'animator-rig-runtime';

// Shell yang wajib ada saat offline. Aset lain di-cache runtime
// (three.js addons, clip library, dll.) saat pertama kali di-fetch.
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/terms.html',
  '/privacy.html',
  '/pose.png',
  '/icon-192.png',
  '/icon-512.png',
  '/fonts/OptimisticAI_VF_Optimized.woff2',
  '/fonts/OptimisticMono_W_TextRegular.woff2',
  '/js/app.js',
  '/vendor/three/three.module.js',
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // allSettled + per-item catch: satu file hilang tidak mematahkan precache
    await Promise.allSettled(
      PRECACHE_URLS.map(url => cache.add(url).catch(() => {}))
    );
  })());
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(k => k !== CACHE_NAME && k !== RUNTIME_CACHE)
        .map(k => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;

  // 1. Hanya GET — cache.put() akan throw untuk POST/PUT/DELETE
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 2. Hanya same-origin; biar browser handle cross-origin apa adanya
  if (url.origin !== self.location.origin) return;

  // 3. .well-known JANGAN pernah disentuh (assetlinks.json untuk verifikasi TWA)
  if (url.pathname.startsWith('/.well-known/')) return;

  // 4. Navigasi (buka halaman): network-first, fallback cached shell
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res && res.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put('/index.html', res.clone()).catch(() => {});
        }
        return res;
      } catch {
        const cache = await caches.open(CACHE_NAME);
        const cached =
          (await cache.match('/index.html')) ||
          (await cache.match('/'));
        return cached || new Response(
          '<!doctype html><meta charset="utf-8"><title>Offline</title>' +
          '<h1>Kamu sedang offline</h1>' +
          '<p>Buka koneksi internet lalu muat ulang.</p>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    })());
    return;
  }

  // 5. Aset statis: stale-while-revalidate — langsung pakai cache,
  //    sambil update di belakang. Aman dari cache.put() gagal.
  event.respondWith((async () => {
    const cached = await caches.match(req);
    const fetchAndCache = fetch(req)
      .then(async res => {
        if (res && res.ok && res.type === 'basic') {
          const cache = await caches.open(RUNTIME_CACHE);
          await cache.put(req, res.clone()).catch(() => {});
        }
        return res;
      })
      .catch(() => null);

    return cached || (await fetchAndCache) || Response.error();
  })());
});