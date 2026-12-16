// Garde tous les fichiers du site sur l'ordinateur : la page s'ouvre et lit les scans même sans réseau.
// Ne voit jamais un document : il ne sert que les fichiers du site (même origine), et ne contacte rien d'autre.
const VERSION = "90f8a075530a";
const FICHIERS = ["./", "app.js", "icone.svg", "lecture.js", "moteur/regles.js", "pdf.js", "polices/atkinson-hyperlegible-400-latin-ext.woff2", "polices/atkinson-hyperlegible-400-latin.woff2", "polices/atkinson-hyperlegible-700-latin-ext.woff2", "polices/atkinson-hyperlegible-700-latin.woff2", "polices/source-serif-4-latin-ext.woff2", "polices/source-serif-4-latin.woff2", "rediger/documents.js", "rediger/exemple.js", "rediger/index.html", "rediger/rediger.css", "rediger/rediger.js", "rediger/relecture.js", "rediger/retablir.js", "style.css", "vendor/pdfjs/LICENSE", "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs", "vendor/tesseract/core/LICENSE", "vendor/tesseract/core/tesseract-core-lstm.wasm.js", "vendor/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js", "vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js", "vendor/tesseract/lang/fra.traineddata.gz", "vendor/tesseract/tesseract.min.js", "vendor/tesseract/worker.min.js", "index.html"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(cles => Promise.all(cles.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
