# React Router: recover lazy routes in an `errorElement`

React Router v6 and v7 catch a route chunk that fails to load. The error goes to the nearest `errorElement` (or route `ErrorBoundary`), where `useRouteError()` returns it. It does not have to reach `window.onerror` or `unhandledrejection`, so `installChunkReload()` alone can miss it. `handleRouteChunkError` from `chunk-reload/react-router` covers that case. The adapter adds no runtime dependencies.

This guide is for data routers, such as `createBrowserRouter` with `RouterProvider`. React Router v7 framework mode loads route modules itself and reloads the page when one fails, so those failures do not reach your error boundary.

## Full example

Give the root route an `errorElement`. It then catches failures from every child route that has no `errorElement` of its own.

```tsx
// src/main.tsx
import { createRoot } from "react-dom/client"
import { createBrowserRouter } from "react-router"
import { RouterProvider } from "react-router/dom"
import { installChunkReload } from "chunk-reload"
import { Layout } from "./Layout"
import { RouteError } from "./RouteError"

installChunkReload()

const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      {
        path: "about",
        lazy: async () => {
          const { About } = await import("./routes/About")
          return { Component: About }
        },
      },
    ],
  },
])

createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />)
```

```tsx
// src/RouteError.tsx
import { useEffect } from "react"
import { isRouteErrorResponse, useRouteError } from "react-router"
import { handleRouteChunkError } from "chunk-reload/react-router"

export function RouteError() {
  const error = useRouteError()

  useEffect(() => {
    handleRouteChunkError(error)
  }, [error])

  if (isRouteErrorResponse(error)) {
    return <h1>{error.status} {error.statusText}</h1>
  }
  return <h1>Something went wrong.</h1>
}
```

In v6, import all of the React Router names from `react-router-dom`. Nothing else changes.

If you use a route `ErrorBoundary` instead of `errorElement`, pass the same component: `ErrorBoundary: RouteError`.

The fallback can show for a moment before the page reloads. It also stays on screen when a reload has already been used in this tab, so write it as real error UI with a way forward, such as a link home.

## What `handleRouteChunkError` does

```ts
handleRouteChunkError(error: unknown, options?: ChunkReloadOptions): boolean
```

It returns `true` when it started a reload and `false` in every other case.

| Error or environment | Result |
| --- | --- |
| Chunk load failure, first one in this tab | Reloads, returns `true` |
| Chunk load failure after the tab already used its reload | Returns `false`, your error UI stays |
| Failure wrapped in `error`, `reason`, `payload` or `cause` | Unwrapped, then handled like the original failure |
| 404, 500 and other `isRouteErrorResponse` values | Returns `false` |
| Any other error thrown by a loader, action or component | Returns `false`, unless your `match` accepts it |
| Server rendering (`window` is undefined) | Returns `false` |
| `sessionStorage` blocked or full | Returns `false`, because a reload could not be limited to one |

See the [chunk-load error reference](error-reference.md) for the messages that count as chunk load failures.

## Together with `installChunkReload()`

Keep both. `installChunkReload()` covers imports outside the router, and `handleRouteChunkError` covers the ones React Router catches. They use the same `sessionStorage` guard, so a failure that reaches both reloads the page once. `handleRouteChunkError` also works without `installChunkReload()`.

## Options

The second argument takes the same options as `installChunkReload`. Options are not shared between the two calls, so pass them to both if you want the same behavior.

```ts
// src/chunkReloadOptions.ts
import type { ChunkReloadOptions } from "chunk-reload"

export const chunkReloadOptions: ChunkReloadOptions = {
  // Check errors that the built-in detector misses.
  match: (error) => error instanceof Error && error.message.includes("remoteEntry.js"),
  // Runs synchronously right before the reload.
  onBeforeReload: ({ previousDeployId, nextDeployId }) => {
    console.info("Reloading after a deploy", { previousDeployId, nextDeployId })
  },
}
```

```ts
installChunkReload(chunkReloadOptions)
handleRouteChunkError(error, chunkReloadOptions)
```

`onBeforeReload` cannot delay the reload, so do not start network requests in it. The [error monitoring guide](error-monitoring.md) shows how to save a record and send it after the page is back.
