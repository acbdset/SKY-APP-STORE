Const CACHE_PREFIX = "sky-app-store-2x";
const CACHE_VERSION = "2026.12.11-fast";
const STATIC_CACHE = `${CACHE_PREFIX}-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `${CACHE_PREFIX}-runtime-${CACHE_VERSION}`;

const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./sw.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return Promise.all(
        PRECACHE_URLS.map((url) =>
          cache.add(url).catch(() => Promise.resolve())
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter(
            (name) =>
              name.startsWith(CACHE_PREFIX) &&
              name !== STATIC_CACHE &&
              name !== RUNTIME_CACHE
          )
          .map((staleName) => caches.delete(staleName))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (!event || !event.data) return;
  if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
  if (event.data.type === "CLEAR_SKY_CACHE") {
    event.waitUntil(
      caches.keys().then((names) => Promise.all(names.map((n) => caches.delete(n))))
    );
  }
});

function isLiveApiOrPayment(urlObj) {
  const host = (urlObj.hostname || "").toLowerCase();
  const path = (urlObj.pathname || "").toLowerCase();
  return (
    host.endsWith(".supabase.co") ||
    path.includes("/rest/v1/") ||
    path.includes("/auth/v1/") ||
    path.includes("/realtime/v1/") ||
    host.includes("paystack.co")
  );
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (!request || request.method !== "GET") return;

  let urlObj;
  try {
    urlObj = new URL(request.url);
  } catch (err) {
    return;
  }

  if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") return;

  // Always prefer fresh network for Supabase API & Paystack checkout scripts
  if (isLiveApiOrPayment(urlObj)) {
    event.respondWith(
      fetch(request).catch(() => caches.match(request))
    );
    return;
  }

  // HTML / Page navigation: Fast network with instant offline fallback
  const acceptHeader = request.headers.get("accept") || "";
  if (request.mode === "navigate" || acceptHeader.includes("text/html")) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const clone = networkResponse.clone();
            caches.open(STATIC_CACHE).then((cache) => {
              cache.put("./index.html", clone).catch(() => {});
            });
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedPage = await caches.match(request);
          return cachedPage || caches.match("./index.html") || caches.match("./");
        })
    );
    return;
  }

  // Same-origin static assets: Cache-first for speed + background refresh
  if (urlObj.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        const fetchAndUpdate = fetch(request)
          .then((freshResponse) => {
            if (freshResponse && freshResponse.ok && freshResponse.type !== "opaque") {
              const copy = freshResponse.clone();
              caches.open(RUNTIME_CACHE).then((cache) => {
                cache.put(request, copy).catch(() => {});
              });
            }
            return freshResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || fetchAndUpdate;
      })
    );
  }
});
