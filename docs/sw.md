# Use chunk-reload with Service Workers and Workbox

Use `chunk-reload/sw` when your app has a Service Worker that can keep serving
a stale `index.html` or a precache manifest with old chunk URLs. Core
`chunk-reload` reloads a tab once when a chunk fails to load. If the Service
Worker answers that reload with the same old HTML shell, the new page still
requests the missing chunks. `chunk-reload/sw` asks active registrations to
check for updates and messages any waiting worker to activate before the
guarded reload, so the reload can pick up the new build.

## Register the adapter

Register `installServiceWorkerChunkReload` in the client entry point, before
the first lazy import that could fail. It listens for the same `error`,
`unhandledrejection` and `vite:preloadError` events as core `chunk-reload`.

```ts
import { installServiceWorkerChunkReload } from "chunk-reload/sw"

const uninstall = installServiceWorkerChunkReload()
```

Pass the core `ChunkReloadOptions` and the Service Worker options together:

```ts
import { installServiceWorkerChunkReload } from "chunk-reload/sw"

const uninstall = installServiceWorkerChunkReload({
  match: (error) =>
    error instanceof Error && error.message.includes("Loading chunk"),
  onBeforeReload({ nextDeployId }) {
    console.info("Reloading after a chunk failed", nextDeployId)
  },
  updateRegistrations: true,
  skipWaitingMessage: { type: "SKIP_WAITING" },
  timeoutMs: 2000,
})

export function unmount() {
  uninstall()
}
```

Calling `uninstall()` more than once is safe. It removes only the listeners
installed by this call.

## Update workers directly

Use `updateServiceWorkers` when you want to nudge workers without waiting for a
chunk failure, for example after showing your own update prompt:

```ts
import { updateServiceWorkers } from "chunk-reload/sw"

await updateServiceWorkers()
```

Both functions accept the same options:

- `updateRegistrations` (default `true`): call `registration.update()` on each
  active registration before messaging waiting workers. Set it to `false` to
  only message a worker that is already waiting.
- `skipWaitingMessage` (default `{ type: "SKIP_WAITING" }`): message posted to
  `registration.waiting`. Pass `null` to disable posting.
- `timeoutMs` (default `2000`): maximum milliseconds to wait for registration
  updates and messages before continuing with the reload. `0` waits for the
  work to settle without a timeout.

Failed `getRegistrations()`, `update()` and `postMessage()` calls are ignored
so the guarded reload can still proceed.

## Receive `SKIP_WAITING` in the Service Worker

The default `skipWaitingMessage` is `{ type: "SKIP_WAITING" }`. Add a `message`
listener in your worker that calls `self.skipWaiting()`:

```js
// sw.js: Workbox or vite-plugin-pwa worker
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting()
  }
})
```

With Workbox in `injectManifest` mode (for example with `vite-plugin-pwa`):

```ts
/// <reference lib="webworker" />
import { precacheAndRoute } from "workbox-precaching"

declare let self: ServiceWorkerGlobalScope

precacheAndRoute(self.__WB_MANIFEST)

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting()
  }
})
```

If your worker uses another message shape, pass it as `skipWaitingMessage` on
both `installServiceWorkerChunkReload` and `updateServiceWorkers`, and match it
in the worker listener. For caching recommendations and `clients.claim()`
guidance, see [bfcache and Service Worker caches](bfcache-and-service-workers.md).

## SSR and safety

- Importing and calling `installServiceWorkerChunkReload` on the server is
  safe. When `window` is undefined it returns a no-op cleanup without adding
  listeners.
- `updateServiceWorkers` returns immediately when `navigator`,
  `navigator.serviceWorker` or `getRegistrations` is absent.
- The adapter reloads only when the one-reload `sessionStorage` guard
  (`chunk-reload:once`) is clear, and core listeners, router adapters and this
  adapter share that guard. After one reload, further chunk failures in the
  same tab session are ignored instead of reloading in a loop. If
  `sessionStorage` is unavailable, the adapter skips the reload.
