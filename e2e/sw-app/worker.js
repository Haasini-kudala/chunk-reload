const deploy = "__DEPLOY_ID__";
const cacheName = `chunk-reload-${deploy}`;
const assets = deploy === "v1" ? ["/"] : ["/", "/chunk-v2.js"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)));
});
self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") {
    // A waiting worker may have asynchronous work to do before activation.
    event.waitUntil(fetch("/skip-waiting", { method: "POST", body: deploy })
      .then(() => self.skipWaiting()));
  }
});

async function serve(request) {
  const snapshot = await (await caches.open(cacheName)).match(request);
  // The old worker uses cached HTML when the network is unavailable. On
  // recovery it can fetch the new page even if activation is still pending.
  if (deploy === "v1" && snapshot) {
    try {
      const response = await fetch(request);
      if (response.ok) return response;
    } catch {
      // Fall back to the cached document.
    }
  }
  return snapshot ?? fetch(request);
}

self.addEventListener("fetch", event => {
  const { pathname } = new URL(event.request.url);
  if (assets.includes(pathname)) event.respondWith(serve(event.request));
});
