/**
 * Bisik Ledger Offline-First Service Worker
 * Network-first with cache fallback for reliable offline financial disclosure auditing.
 */

const CACHE_NAME = "bisik-ledger-v1";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./src/parsers/financial-parsers.mjs",
  "./src/auditor/financial-auditor.mjs",
  "./src/ml/financial-risk-model.mjs",
  "./src/ml/evaluator.mjs",
  "./src/data/financial-scenarios.mjs",
  "./src/data/benchmark-dataset.mjs",
  "./src/export/ledger-exporter.mjs",
  "./src/ui/vault-3d.mjs",
  "./assets/logo-mark.svg",
  "./assets/guilloche-light.svg",
  "./assets/guilloche-dark.svg",
  "./assets/fonts/instrument-serif-regular.woff2",
  "./assets/fonts/instrument-serif-italic.woff2",
  "./assets/fonts/instrument-sans-latin.woff2",
  "./assets/fonts/jetbrains-mono-latin.woff2"
];

self.addEventListener("install", (ev) => {
  ev.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(CORE_ASSETS)).then(() => self.skipWaiting()).catch(() => {}));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (ev) => {
  if (ev.request.method !== "GET") return;
  const url = new URL(ev.request.url);
  if (url.origin !== self.location.origin) return;
  ev.respondWith(
    fetch(ev.request)
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(ev.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(ev.request).then((m) => m || caches.match("./index.html")))
  );
});
