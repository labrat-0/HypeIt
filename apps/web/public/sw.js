// Minimal service worker: makes HypeIt an installable PWA without pinning users
// to stale app bundles after deploy. Navigations/HTML are network-first; hashed
// assets remain stale-while-revalidate. API/cross-origin requests hit network.
const CACHE = "hypeit-v2";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  )
);

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // network for API etc.
  const acceptsHtml = e.request.mode === "navigate" || e.request.headers.get("accept")?.includes("text/html");
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(e.request);
      const net = fetch(e.request, { cache: acceptsHtml ? "no-store" : "default" })
        .then((res) => {
          if (res.ok) cache.put(e.request, res.clone());
          return res;
        })
        .catch(() => hit);
      return acceptsHtml ? net || hit : hit || net;
    })
  );
});
