const CACHE_NAME = "bisik-ledger-v4";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./assets/logo-mark.svg",
  "./assets/fonts/instrument-serif-regular.woff2",
  "./assets/fonts/instrument-serif-italic.woff2",
  "./assets/fonts/instrument-sans-latin.woff2",
  "./assets/fonts/jetbrains-mono-latin.woff2",
  "./src/ai/local-financial-analyst.mjs",
  "./src/auditor/financial-auditor.mjs",
  "./src/data/financial-scenarios.mjs",
  "./src/data/benchmark-dataset.mjs",
  "./src/ml/financial-risk-model.mjs",
  "./src/ml/evaluator.mjs",
  "./src/parsers/financial-parsers.mjs",
  "./src/export/ledger-exporter.mjs",
  "./src/ui/vault-3d.mjs"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((resp) => {
        if (resp && resp.ok && resp.type === "basic") {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return resp;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
