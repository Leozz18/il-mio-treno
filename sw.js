// Service worker: network-first per la shell dell'app, così un aggiornamento
// del codice arriva subito anche se ci si dimentica di cambiare versione
// della cache; la cache resta come fallback offline.
// Le chiamate /api e /_vercel non vengono mai messe in cache: dati live.
const CACHE = "il-mio-treno-v11";
const SHELL = [
  "./", "index.html", "style.css", "app.js",
  "js/logica.js", "js/api.js", "js/gps.js", "js/salvataggi.js",
  "manifest.json", "icons/icon.svg",
];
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
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.includes("/api/") || url.pathname.includes("/_vercel/")) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copia = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copia));
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(e.request);
        if (hit) return hit;
        if (e.request.mode === "navigate") return caches.match("index.html");
        throw new Error("Offline e risorsa non in cache");
      })
  );
});
