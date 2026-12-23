// Utrullingen bytter ut «dev» med versjonen, så telefonene henter den nye utgaven.
const VERSION = 'maskevenn-dev';
const FILES = ['./', 'index.html', 'style.css', 'felling.js', 'lager.js', 'disk.js', 'app.js', 'figtree.woff2',
  'manifest.webmanifest', 'ikon-salvie.svg', 'ikon-salvie-180.png', 'ikon-salvie-192.png', 'ikon-salvie-512.png', 'ikon-salvie-maskable-512.png'];
// PDF-leseren er stor og endres sjelden, så den ligger for seg selv og hentes ikke på nytt for hver versjon.
// Byttes filene i pdfjs/, må navnet byttes. Testen i test/app.test.js sier hva det skal være.
const PDFJS = 'pdfjs-6c98ff0d';
const PDFJS_FILES = ['pdfjs/pdf.js', 'pdfjs/pdf.worker.js', 'pdfjs/jbig2.wasm', 'pdfjs/openjpeg.wasm', 'pdfjs/qcms_bg.wasm'];
async function fetchReader() {
  const c = await caches.open(PDFJS);
  const have = (await c.keys()).length;
  if (have < PDFJS_FILES.length) await c.addAll(PDFJS_FILES.map((f) => new Request(f, { cache: 'reload' })));
}

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => fetchReader().catch(() => {})) // appen skal virke selv om leseren ikke lot seg hente
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => /^(maskevenn|pdfjs)-/.test(k) && ![VERSION, PDFJS].includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  if (new URL(e.request.url).pathname.endsWith('/konto.php')) return; // innloggingen går alltid rett til serveren
  const reader = new URL(e.request.url).pathname.includes('/pdfjs/');
  e.respondWith(caches.open(reader ? PDFJS : VERSION)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(e.request)));
});
