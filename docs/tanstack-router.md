# Recover lazy route chunks in TanStack Router

This guide uses `@tanstack/react-router`. A route error boundary can catch a
failed dynamic import before the error reaches the global `error` or
`unhandledrejection` listeners. Use `chunk-reload/tanstack-router` in the
router's catch callback to handle those errors. The adapter adds no runtime
dependencies. The examples were type-checked with TanStack Router 1.172.1,
React 18 and Vite 7.3.8.

## Register a router-wide handler

In your app, run `npm install chunk-reload`. The following example uses a
code-based router with a lazy route file. In a file-based router, use your
existing generated `routeTree` instead.

```tsx
// src/main.tsx
import { createRoot } from "react-dom/client"
import {
  createRootRoute, createRoute, createRouter, Link, Outlet, RouterProvider,
} from "@tanstack/react-router"
import { handleTanStackRouterChunkError } from "chunk-reload/tanstack-router"

function RouteError() {
  return <p>Could not load this page. <a href="/">Go home</a>.</p>
}

const rootRoute = createRootRoute({
  component: () => <><Link to="/settings" preload={false}>Settings</Link><Outlet /></>,
})
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => <p>Home</p>,
})
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "settings",
}).lazy(() => import("./settings.lazy").then((m) => m.Route))

const routeTree = rootRoute.addChildren([indexRoute, settingsRoute])
const router = createRouter({
  routeTree,
  defaultErrorComponent: RouteError,
  defaultOnCatch: (error) => {
    handleTanStackRouterChunkError(error)
  },
})

declare module "@tanstack/react-router" {
  interface Register { router: typeof router }
}

createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />)
```

```tsx
// src/settings.lazy.tsx
import { createLazyRoute } from "@tanstack/react-router"

export const Route = createLazyRoute("/settings")({
  component: () => <p>Settings page</p>,
})
```

Set `defaultErrorComponent` along with `defaultOnCatch` so that routes without
an error component of their own have a catch boundary. Keep the error component
in the eager part of your app, rather than in a chunk that may fail to load.
The fallback may appear briefly before the reload; it remains useful when a
reload is not possible or the error is unrelated to a chunk.

## Route-specific handling

If a route defines `onCatch`, it replaces the router's `defaultOnCatch` for that
boundary. Call the helper there as well, alongside whatever other error
handling the route needs. For example, replace `settingsRoute` above with:

```tsx
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "settings",
  errorComponent: RouteError,
  onCatch: (error) => {
    handleTanStackRouterChunkError(error)
  },
}).lazy(() => import("./settings.lazy").then((m) => m.Route))
```

Use the catch callback for the reload side effect, not the error component's
render function. See the TanStack Router
[router options](https://tanstack.com/router/latest/docs/api/router/RouterOptionsType)
and [route options](https://tanstack.com/router/latest/docs/api/router/RouteOptionsType)
for the default and per-route hooks.

## What happens when a chunk fails

```ts
handleTanStackRouterChunkError(error: unknown, options?: ChunkReloadOptions): boolean
```

The result tells you whether this call initiated a page reload, not whether the
next page has already loaded:

| Error or environment | Result |
| --- | --- |
| First matching chunk error, storage available | Reloads, returns `true` |
| `chunk-reload:once` already set | Returns `false` |
| Router's `tanstack_router_reload:<message>` marker already present | Returns `false` |
| Non-chunk error (unless accepted by `match`) | Returns `false` |
| Server rendering (`window` is undefined) | Returns `false` without accessing storage |
| `sessionStorage` unavailable, blocked or full | Returns `false` |

TanStack Router's own `lazyRouteComponent` (also used by automatic component
code splitting) attempts to reload for some missing-module errors. It records
`tanstack_router_reload:<message>` in `sessionStorage`, using the error's message.
If the same module fails again and reaches your catch callback, the adapter
checks that exact key before attempting its own recovery. It does **not** add a
second reload for that error, even if `chunk-reload:once` is not set.

The adapter covers other chunk failures that the built-in router recovery does
not handle, including lazy route configuration files, imports in loaders, and
some bundler-specific chunk errors. See the
[chunk error reference](error-reference.md) for recognized error messages.
These checks are separate from TanStack Router's own marker; different lazy
module errors can have different router markers. Do not clear the storage
markers as part of navigation or error handling.

The helper itself is safe to import in SSR code. Use it in the shared router
configuration if needed; call browser mounting code only in the client entry.

## Options and global listeners

Add `installChunkReload()` in the client entry to handle chunk errors outside
router catch boundaries, such as an uncaught dynamic import or Vite preload
error. The adapter also works without the global installer. The global listener
and the router adapter both check the same `chunk-reload:once` key, so a failure
handled by either path cannot trigger another reload through either of these
chunk-reload paths in that tab session.

Pass the same `ChunkReloadOptions` to each path if you want the same matching
and before-reload callback. For example, put the options and callback in the
client entry before creating the router, then use `defaultOnCatch: onCatch`
in the router options in place of the earlier callback:

```ts
import { installChunkReload, type ChunkReloadOptions } from "chunk-reload"
import { handleTanStackRouterChunkError } from "chunk-reload/tanstack-router"

const options: ChunkReloadOptions = {
  match: (error) => error instanceof Error && error.name === "LazyRouteImportError",
  onBeforeReload({ previousDeployId, nextDeployId }) {
    console.info("Reloading after a chunk failure", { previousDeployId, nextDeployId })
  },
}

installChunkReload(options)
const onCatch = (error: unknown) => {
  handleTanStackRouterChunkError(error, options)
}
```

`match` extends the built-in detector, for example if your app wraps failed
imports in its own error type. It cannot override the storage guards.
`onBeforeReload` runs synchronously after the guard is recorded, just before a
reload initiated by chunk-reload. It is not called for TanStack Router's own
reload, nor can it delay the reload. The IDs are from the stored deploy
transition and the currently loaded page, and may be `null`.

## Deploy IDs with Vite

For a client app whose HTML is built by Vite, the [Vite plugin](vite-plugin.md)
can add the `deploy-id` meta tag and install the global listeners. Add it to your
existing Vite configuration, leaving your TanStack Router plugins in place.
Use an ESM Vite config (`vite.config.mts` or `vite.config.ts` in an ESM app):

```ts
import { defineConfig } from "vite"
import { chunkReloadPlugin } from "chunk-reload/vite"

export default defineConfig({
  plugins: [chunkReloadPlugin({ install: false })],
})
```

This uses `install: false` because the custom-options example above installs
the global listeners manually. If you do not need custom options, use
`chunkReloadPlugin()` instead and omit the manual `installChunkReload()` call;
the injected side-effect import takes no options. In either case, keep the
router catch callback for errors caught by the router. The plugin generates a
build fingerprint automatically, or you can pass an explicit `deployId` from
your release process. For SSR-rendered HTML, supply the deploy ID in your own
client document rather than relying on the Vite plugin to modify server output.

## Try it on a staging deployment

Use built client assets, not the dev server. To exercise the adapter by itself,
use the lazy route file in the first example and temporarily leave out the
manual global installer (use `install: false` if you use the Vite plugin).

1. Deploy release A and open it in a fresh tab. Do not visit or preload the
   Settings route. The example disables link preloading for this reason.
2. Change the content of the lazy Settings route, build and deploy release B.
   On staging only, remove A's old lazy chunk and verify the old URL now
   returns 404, rather than an HTML fallback with a successful status.
3. With DevTools Network open (enable Preserve log), click Settings in the old
   tab. Check for the failed chunk request and one document reload. The value
   of `sessionStorage.getItem("chunk-reload:once")` should be `"1"`.
4. Confirm the loaded document is release B, and the new Settings route can
   open (follow the link again if the reload returned you to Home).
5. In a fresh tab, use DevTools request blocking to keep the Settings chunk
   unavailable even after the reload. The first failure reloads once; later
   attempts must leave the normal route error UI visible rather than loop.

To check specifically that the adapter respects TanStack Router's own reload,
repeat step 5 in a fresh tab, with a route loaded through
`lazyRouteComponent(() => import("./Settings"))` instead of `route.lazy()`.
Keep the same chunk URL blocked across the reload and leave the global listener
off for this test. When the router handles a recognized missing-module error,
it sets its `tanstack_router_reload:<message>` marker and reloads once. On the
repeated failure, check that the marker is still present, the route error UI
appears, and `chunk-reload:once` has not been set by the adapter. This shows the
adapter did not initiate another reload.

Re-enable the global listeners for your normal configuration if needed. Use a
fresh tab when repeating the tests; neither guard should be reset in production
just to retry a failing chunk. If recovery does not happen, see
[troubleshooting](troubleshooting.md).
