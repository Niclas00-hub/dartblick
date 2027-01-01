// Neue Versionen kommen sofort an (erst Netz); ohne Verbindung startet die App aus dem Speicher.
const CACHE = 'dartblick';
const FILES = ['./', 'style.css', 'config.js', 'manifest.webmanifest', 'fonts/barlow-condensed-latin-700-normal.woff2',
  'icons/180.png', 'icons/192.png', 'lib/peerjs.min.js', 'lib/qrcode.js', 'lib/jsqr.js',
  ...['account', 'align', 'app', 'board', 'cam', 'camera', 'checkout', 'crop', 'detector', 'face', 'finder', 'homography', 'install', 'link', 'live', 'log', 'match', 'online', 'profile', 'scan', 'setup', 'speech', 'store', 'view', 'worker', 'x01'].map(f => `js/${f}.js`)];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const r = await fetch(e.request, { cache: 'no-cache' });
      if (r.ok) cache.put(e.request, r.clone());
      return r;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
