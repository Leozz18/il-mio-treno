// Service worker base: cache della shell dell'app.
// Le chiamate /api non vengono mai messe in cache: i dati treno devono essere live.
const CACHE = "il-mio-treno-v8";
const SHELL = ["./", "index.html", "style.css", "app.js", "manifest.json", "icons/icon.svg"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.includes("/api/") || url.pathname.includes("/_vercel/")) return; // sempre rete per dati live e analytics
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request))
  );
});
