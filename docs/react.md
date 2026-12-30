# Use chunk-reload with React

`chunk-reload/react` needs React 18 or newer. `react` is an optional peer
dependency, so the core package and `chunk-reload/install` still have no
dependencies. The adapter uses your app's existing React dependency. Use
`useChunkReload` for failed chunk loads that reach browser events and
`ChunkReloadBoundary` for failed lazy imports that React catches during
rendering.

## Install the browser listeners

Call the hook once in your root component. It installs the listeners in an
effect and removes them on unmount. React Strict Mode can run setup, cleanup
and setup again in development. Each setup has its own cleanup, so that cycle
does not leave duplicate listeners. For an early opt-out, call the stable
uninstall function returned by the hook. It removes the listeners until the
component remounts and can be called again safely.

```tsx
import { useChunkReload } from "chunk-reload/react"

export function App() {
  const stop = useChunkReload({
    onBeforeReload({ nextDeployId }) {
      console.info("Reloading after a chunk failure", nextDeployId)
    },
  })

  return <button onClick={stop}>Disable global reload listeners</button>
}
```

The hook accepts an optional `match(error)` predicate for failures that the
built-in detector misses. Its `onBeforeReload` callback runs synchronously
just before the global listener triggers a reload, after the one-reload check
has passed. It receives the error and the previous and next deploy IDs.

## Recover a lazy route

Put `ChunkReloadBoundary` outside `Suspense`. The Suspense fallback is the
loading UI while the import is pending. The chunk boundary handles a rejected
import after React catches it.

```tsx
import { lazy, Suspense } from "react"
import { ChunkReloadBoundary } from "chunk-reload/react"

const Settings = lazy(() => import("./Settings"))

export function SettingsRoute() {
  return (
    <ChunkReloadBoundary fallback={<p>Could not load settings. Refresh to retry.</p>}>
      <Suspense fallback={<p>Loading settings…</p>}>
        <Settings />
      </Suspense>
    </ChunkReloadBoundary>
  )
}
```

The boundary attempts a guarded reload for a matching chunk error and renders
nothing while the reload starts. After a reload has already been attempted in
the same tab session, the boundary shows `fallback`. It also shows the
fallback for unrelated errors and when session storage is unavailable. Pass
a React node or a function that receives the error. Omit `fallback` to let
React pass those errors to an outer error boundary.

The boundary's `match(error)` adds an app-specific check, just as with the
hook. Its `deployId` prop overrides the ID read from the page, and
`storageKey` sets its one-reload guard key. Keep the default
`chunk-reload:once` when using the hook and boundary together so they share
one reload per tab session. The boundary does not take `onBeforeReload`.
That callback applies to reloads initiated by the hook's listeners.

## Use with SSR and build plugins

Importing the adapter and rendering these components on the server does not
require `window` or `sessionStorage`. The hook installs listeners after the
component mounts in the browser. The boundary attempts recovery when React
catches a lazy import failure on the client.

The [Vite plugin](vite-plugin.md) and
[Webpack and Rspack plugin](webpack-plugin.md) can inject a deploy ID into
built HTML. To let the React hook own the global listeners, set
`chunkReloadPlugin({ install: false })` or
`chunkReloadWebpackPlugin({ install: false })` in the build config. If you
keep the plugin's installer enabled, use the React boundary on its own. Keep
the boundary's `deployId` unset to use the deploy ID injected into the page.
