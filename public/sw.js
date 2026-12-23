// Cache hors connexion : pages, scripts et styles.
const CACHE = "augusconversion-v9";
const PAGES = ["/", "/outils"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const page of PAGES) {
        const res = await fetch(page, { cache: "reload" });
        const html = await res.clone().text();
        await cache.put(page, res);
        const fichiers = [...new Set(html.match(/\/_next\/static\/[^"'\\\s)]+/g) || [])];
        await Promise.all(fichiers.map((f) => cache.add(f).catch(() => {})));
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((noms) => Promise.all(noms.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  const garder = (res) => {
    if (res.ok) {
      const copie = res.clone();
      caches.open(CACHE).then((c) => c.put(request, copie));
    }
    return res;
  };
  event.respondWith(
    url.pathname.startsWith("/_next/static/")
      ? caches.match(request).then((hit) => hit || fetch(request).then(garder))
      : fetch(request).then(garder).catch(() => caches.match(request, { ignoreSearch: true }))
  );
});
