/* AirShare Progressive Web App Service Worker */
const SHELL_CACHE = "airshare-shell-v1";
const RUNTIME_CACHE = "airshare-runtime-v1";
const ALLOWED_CACHES = new Set([SHELL_CACHE, RUNTIME_CACHE]);

function getBasePath() {
  try {
    const scopeUrl = new URL(self.registration.scope);
    return scopeUrl.pathname.endsWith("/") ? scopeUrl.pathname : `${scopeUrl.pathname}/`;
  } catch {
    return "/airshare/";
  }
}

self.addEventListener("install", (event) => {
  const base = getBasePath();
  const precacheUrls = [
    base,
    `${base}index.html`,
    `${base}manifest.json`,
    `${base}icon-192.png`,
    `${base}icon-512.png`,
    `${base}icon-maskable-192.png`,
    `${base}icon-maskable-512.png`,
    `${base}apple-touch-icon.png`,
    `${base}logo.jpg`,
    `${base}favicon.ico`,
  ];

  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          precacheUrls.map((url) =>
            cache.add(new Request(url, { cache: "reload" }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => (ALLOWED_CACHES.has(key) ? Promise.resolve() : caches.delete(key)))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Never intercept non-GET requests or byte-range media requests
  if (request.method !== "GET" || request.headers.has("range")) {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Strictly bypass cross-origin API, OAuth, Google Drive, and Worker requests
  if (url.origin !== self.location.origin) {
    return;
  }

  const base = getBasePath();
  if (!url.pathname.startsWith(base)) {
    return;
  }

  // Never cache service worker script itself
  if (url.pathname === `${base}sw.js`) {
    return;
  }

  // 1. HTML Navigation: Network-first with cached shell fallback for offline launches
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(`${base}index.html`, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached =
            (await caches.match(`${base}index.html`)) ||
            (await caches.match(base));
          return (
            cached ||
            new Response("AirShare is offline. Reconnect to load your workspace.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            })
          );
        })
    );
    return;
  }

  // 2. Content-hashed Vite build bundles (/airshare/assets/*): Cache-first
  if (url.pathname.startsWith(`${base}assets/`)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        });
      })
    );
    return;
  }

  // 3. Static shell files (manifest, icons, logos): Stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
