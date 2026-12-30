# Install and options

```sh
npm install chunk-reload
```

Import the installer once at the top of your app's client entry file:

- **Vite (`src/main.ts` or `src/main.tsx`):**
  ```ts
  import "chunk-reload/install"
  ```
- **webpack (`src/index.ts` or `src/index.js`):**
  ```ts
  import "chunk-reload/install"
  ```
- **Next.js App Router (`app/providers.tsx`, or a client component rendered in `app/layout.tsx`):**
  ```ts
  "use client"
  import "chunk-reload/install"
  ```
- **React component cleanup (`useEffect`, including StrictMode):**
  ```tsx
  import { useEffect } from "react"
  import { installChunkReload } from "chunk-reload"

  export function ChunkReloadListener() {
    useEffect(() => installChunkReload(), [])
    return null
  }
  ```

For Vite, Webpack, Rspack, or esbuild, you can use a build plugin instead of a
manual import. See the [Vite](vite-plugin.md), [Webpack](webpack-plugin.md),
[Rspack](rspack-plugin.md), and [esbuild](esbuild-plugin.md) guides.

For framework routers that catch chunk failures before the global listener,
see the [framework recipes](framework-recipes.md) and the adapter guides linked
from the README.

## Custom matching

Common error messages the built-in detector handles:

- `TypeError: Failed to fetch dynamically imported module`
- `TypeError: error loading dynamically imported module`
- `ChunkLoadError: Loading chunk`
- `Loading CSS chunk`
- `Failed to load chunk`
- `Importing a module script failed`
- `Unable to preload CSS for`

For app-specific errors, call the installer directly:

```ts
import { installChunkReload } from "chunk-reload"

installChunkReload({
  match: (error) => error instanceof Error && error.message === "App loader: bundle missing",
})
```

`match` runs only when built-in detection misses an error. Returning `true` uses
the same one-reload guard. If `match` throws, the error is ignored.

See the [chunk-load error reference](error-reference.md) for example messages,
event paths, and default matches.

## Cleanup before reload

To run synchronous cleanup or save local state right before the reload, pass
`onBeforeReload`:

```ts
installChunkReload({
  onBeforeReload: ({ error, previousDeployId, nextDeployId }) => {
    localStorage.setItem("last-reload", JSON.stringify({ previousDeployId, nextDeployId }))
  },
})
```

`onBeforeReload` runs once after the sessionStorage guard is written and right
before `location.reload()`. If it throws, the error is ignored and the reload
still runs.

## Classify without reloading

To classify an error in your own logger without installing the reload listener,
import `isChunkLoadFailure` from the package root. It returns a boolean and does
not reload the page:

```ts
import { isChunkLoadFailure } from "chunk-reload"

function reportError(error: unknown) {
  const category = isChunkLoadFailure(error) ? "chunk load" : "application"
  console.error(category, error)
}
```

`isChunkLoadFailure` unwraps nested `error`, `reason`, and `payload` properties
(one level) and walks `cause` chains safely against cycles. The matched message
substrings are also re-exported from the package root as read-only
`CHUNK_LOAD_MESSAGES`.
