const CACHE = "lekhak-v1.4"; // app files only; the model lives in "lekhak-models" and is never touched here
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon.svg", "worker.js"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k.startsWith("lekhak-v")).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.hostname === "api.anthropic.com") return;
  // Model weights are cached in IndexedDB by parakeet.js itself.
  if (u.hostname.includes("huggingface.co") || u.hostname.includes("hf.co")) return;
  const sameOrigin = u.origin === location.origin;
  const cacheable = sameOrigin || u.hostname.includes("jsdelivr");
  const store = res => { if (res.ok && cacheable) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return res; };
  if (sameOrigin) {
    // App files: network first so updates show up, cache when offline.
    e.respondWith(fetch(e.request).then(store).catch(() => caches.match(e.request).then(h => h || caches.match("index.html"))));
  } else {
    // Library files are versioned: cache first.
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(store)));
  }
});
