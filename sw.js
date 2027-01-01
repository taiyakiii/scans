// Offline cache for Scans. tools/build.py fills in VERSION and FILES.
// Only touches caches named "scans-*" (other apps can share this github.io origin).
const VERSION = '1a71c03343';
const FILES = [ "./", "app.js", "icon-180.png", "icon-192.png", "icon-512.png", "index.html", "manifest.webmanifest", "parse.js", "style.css", "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs", "vendor/pdfjs/wasm/jbig2.wasm", "vendor/pdfjs/wasm/jbig2_nowasm_fallback.js", "vendor/pdfjs/wasm/openjpeg.wasm", "vendor/pdfjs/wasm/openjpeg_nowasm_fallback.js", "vendor/tesseract/lang/eng.traineddata.gz", "vendor/tesseract/tesseract-core-simd-lstm.js", "vendor/tesseract/tesseract-core-simd-lstm.wasm", "vendor/tesseract/tesseract.esm.min.js", "vendor/tesseract/worker.min.js", "zip.js" ];
const CACHE = 'scans-' + VERSION;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('scans-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true }) ||
      (req.mode === 'navigate' ? await cache.match('./index.html') : undefined);
    return hit || fetch(req);
  })());
});
