# Chunk errors caught by frameworks

The global listener handles `window` `error`, `unhandledrejection`, and
`vite:preloadError` events. A framework can catch a failed lazy import before any
of these events fire. If its fallback appears but the tab does not reload, check
the framework's error hook and the Network panel for the failed chunk request.

Install `import "chunk-reload/install"` once in your browser entry, before rendering
or starting navigation. In an existing error hook, classify the original error
with `isChunkLoadFailure()` from `chunk-reload`, then use the browser's
[`reportError()`](https://developer.mozilla.org/en-US/docs/Web/API/Window/reportError)
to dispatch a `window` `error` event. Classification alone does not reload.
These recipes assume a browser with `reportError()` support. Keep your normal
handling for unrelated errors; do not rethrow errors just to force a reload.

## React.lazy inside an error boundary

Forward from `componentDidCatch`, not from rendering. `Suspense` handles loading;
the boundary handles a rejected import and keeps a fallback available.

```jsx
import { Component, lazy, Suspense } from "react"
import { isChunkLoadFailure } from "chunk-reload"

const Page = lazy(() => import("./Page"))

class Boundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error) {
    if (isChunkLoadFailure(error)) window.reportError(error)
    else console.error(error)
  }
  render() {
    return this.state.failed
      ? <p>Page unavailable. <a href="/">Go home</a></p>
      : this.props.children
  }
}

export default function App() {
  return <Boundary><Suspense fallback={<p>Loading...</p>}><Page /></Suspense></Boundary>
}
```

If you prefer the built-in boundary, see [the React adapter](react.md).

## Vue Router router.onError()

Register the hook on your existing router before `app.use(router)`. Keep the app
shell and an error message outside `RouterView`, so a failed navigation still
leaves working navigation. This is an alternative to
[the router adapter](vue.md); use one forwarding path.

```js
import { isChunkLoadFailure } from "chunk-reload"

const stop = router.onError((error) => {
  if (isChunkLoadFailure(error)) window.reportError(error)
  else console.error(error)
})
```

Call `stop()` when disposing of the router. If you call `router.push()` yourself,
also handle its rejected promise in your existing navigation error UI. The hook
does not turn a failed navigation into a successful one.

## Angular custom ErrorHandler

Register the handler in your existing `ApplicationConfig` providers passed to
`bootstrapApplication()`, alongside your other providers:

```ts
import { ErrorHandler, Injectable, type ApplicationConfig } from "@angular/core"
import { isChunkLoadFailure } from "chunk-reload"

@Injectable()
export class ChunkErrorHandler extends ErrorHandler {
  override handleError(error: unknown): void {
    if (isChunkLoadFailure(error)) window.reportError(error)
    else super.handleError(error)
  }
}

export const appConfig: ApplicationConfig = {
  providers: [{ provide: ErrorHandler, useClass: ChunkErrorHandler }],
}
```

This covers errors Angular sends to `ErrorHandler`, such as a rejected import
consumed by `AsyncPipe`. Handle promises your own code catches at their call site.
Keep a usable error message and navigation in the app shell.

If `provideBrowserGlobalErrorListeners()` or another bridge already forwards
`window` errors to `ErrorHandler`, the global chunk listener already receives
those errors. Do not forward them back with `reportError()`: that creates a loop.
Use the recipe only for errors caught before reaching `window`, without such a
bridge, or have your bridge exclude errors it has already forwarded.

## Verify with a blocked chunk

Tested with Chrome 156.0.8078.79 and esbuild 0.25.11 using blocked dynamic-import
requests in small apps (no Vite preload helper):

| Framework | Without forwarding | With forwarding |
| --- | --- | --- |
| React / React DOM 18.3.1, development | React already emits a global `error`; reload occurs | Still only one reload |
| React / React DOM 18.3.1, production | Boundary fallback, no global event or reload | One reload, then usable fallback |
| Vue 3.5.22 / Vue Router 4.6.3 | `onError` runs; handled `router.push()` rejection stays local | One reload, then usable app shell |
| Angular 20.3.0, zoneless, `AsyncPipe` consuming a lazy import | `ErrorHandler` runs, no global event or reload | One reload, then usable app shell |

The Angular fixture did not install a browser-global error bridge. Each
forwarding case kept the chunk blocked for a second failure and verified that
the home link still worked. Repeat in your app and bundler:

1. Serve a small app with a lazy import and the listener installed. In DevTools,
   block only the lazy chunk's URL, then trigger its loading.
2. With forwarding disabled, inspect `error`, `unhandledrejection`, and
   `vite:preloadError` events. If one already reaches `window`, forwarding is not
   needed for that path. Development and production builds can differ.
3. Enable the recipe and start in a fresh tab. Confirm one reload and
   `sessionStorage.getItem("chunk-reload:once") === "1"`.
4. Leave the chunk blocked and trigger loading again. Confirm no second reload
   and that the fallback's home link or navigation still works.
5. Remove the block. Clear the once flag only when resetting this local test.

The same one-reload-per-tab guard applies to forwarded errors, including repeated
reports of the same failure. An already-used guard, unavailable storage, or an
unmatched error can leave the tab on its fallback. Never depend on a reload to
make the UI usable. See [troubleshooting](troubleshooting.md).
