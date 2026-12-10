
const CACHE_PREFIX = "syncspace-";
const VERSION = CACHE_PREFIX + "v2";
const APP_SHELL = ["/", "/index.html", "/syncspace-logo.svg", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== VERSION).map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

async function save(request, response) {
  if (response.ok) {
    const cache = await caches.open(VERSION);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin || /^\/(api|ws|neko)(\/|$)/.test(url.pathname)) return;

  const cacheKey = request.mode === "navigate" ? "/index.html" : request;
  const fetchAndCache = () => fetch(request).then((response) => save(cacheKey, response));
  if (request.mode !== "navigate" && url.pathname.startsWith("/assets/")) {
    event.respondWith(caches.match(cacheKey, { cacheName: VERSION }).then((cached) => cached ?? fetchAndCache()));
  } else {
    event.respondWith(fetchAndCache().catch(() => caches.match(cacheKey, { cacheName: VERSION })));
  }
});
