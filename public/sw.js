// NOTE: cache name renamed from "historiamap-*" to "altay-*" to match the project name.
// The activate handler below already deletes any cache whose name doesn't match CACHE_NAME,
// so old "historiamap-*" caches will be cleaned up automatically on next activation.
const CACHE_NAME = 'altay-v1.3';
const ASSETS_TO_CACHE = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg'
];

// Install event
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Cache each asset independently: one missing/broken asset (e.g. a stale
      // path after a rename) must not abort install for the rest, unlike cache.addAll().
      return Promise.all(
        ASSETS_TO_CACHE.map((url) => cache.add(url).catch(() => {}))
      );
    }).then(() => self.skipWaiting())
  );
});

// Activate event
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cache) => {
          if (cache !== CACHE_NAME) {
            return caches.delete(cache);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch event: Network first, fallback to cache
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = event.request.url;

  // Bypass SW for tile layers & external API calls
  if (
    url.includes('tile.openstreetmap.org') ||
    url.includes('arcgisonline.com') ||
    url.includes('cartocdn.com') ||
    url.includes('opentopomap.org') ||
    url.includes('overpass-api.de') ||
    url.includes('nominatim.openstreetmap.org') ||
    url.includes('wikipedia.org') ||
    // Prebuilt Turkey POI data: left to the normal HTTP cache (ETag revalidation picks up the
    // weekly refresh) and kept out of this cache so it can't grow with every visited region.
    url.includes('/data/poi/')
  ) {
    return;
  }

  // Leave cross-origin images, styles and fonts to the browser. Re-fetching them here is checked
  // against the CSP's connect-src instead of img-src/style-src/font-src, so place photos from
  // upload.wikimedia.org were blocked on every visit after the first. Opaque responses were
  // never cached below anyway.
  if (event.request.destination && new URL(url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        // Cache static assets dynamically
        if (response.status === 200) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      })
      .catch(() => {
        return caches.match(event.request).then((cached) => {
          if (cached) return cached;
          // Offline navigation with no matching cache entry: fall back to the
          // cached shell instead of letting the fetch reject.
          if (event.request.mode === 'navigate') {
            return caches.match('/index.html');
          }
          return Response.error();
        });
      })
  );
});
