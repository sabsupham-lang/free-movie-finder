// Tally service worker: keeps the app working offline. Data never passes through here; it lives in the page's local storage.
const CACHE = "tally-v1";
const ASSETS = ["/", "/manifest.webmanifest", "/icon-180.png", "/icon-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Serve from cache straight away, refresh the cache in the background.
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== location.origin) return;
  const key = r.mode === "navigate" ? "/" : r;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(key, { ignoreSearch: true });
    const fresh = fetch(r).then((res) => { if (res.ok && res.type === "basic") c.put(key, res.clone()); return res; }).catch(() => hit);
    return hit || fresh;
  }));
});
