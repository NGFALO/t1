const CACHE = "t1-engraver-10";
const CORE = [
  "./",
  "./index.html",
  "./app.js",
  "./gcode.js",
  "./styles.css",
  "./manifest.webmanifest",
  "./fonts/roboto-400.woff2",
  "./fonts/roboto-500.woff2",
  "./fonts/roboto-700.woff2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
  )));
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/api/") || url.pathname.endsWith(".zip")) return;
  event.respondWith(
    fetch(event.request).then((response) => {
      if (response.ok && event.request.method === "GET") {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
      }
      return response;
    }).catch(() => caches.match(event.request).then((hit) => hit || caches.match("./index.html"))),
  );
});
