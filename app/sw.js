// Utrullingen bytter ut «dev» med versjonen, så telefonene henter den nye utgaven.
const VERSION = 'maskevenn-dev';
const FILES = ['./', 'index.html', 'style.css', 'felling.js', 'lager.js', 'app.js', 'figtree.woff2',
  'manifest.webmanifest', 'ikon-salvie.svg', 'ikon-salvie-180.png', 'ikon-salvie-192.png', 'ikon-salvie-512.png', 'ikon-salvie-maskable-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('maskevenn-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(e.request)));
});
