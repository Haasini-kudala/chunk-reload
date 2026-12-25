# Use chunk-reload with Vue Router

Use Vue 3, a current Vue Router 4 release and a version of `chunk-reload` that
exports `chunk-reload/vue`. This example was tested with Vue Router 4.6.5.
Vue Router catches failed lazy route imports and passes them to
`router.onError`. The adapter subscribes there using your app's existing router
and adds no runtime dependencies.

Vue Router 4.0.0 replaces lazy import errors with a generic component
resolution error. Upgrade Vue Router if your error handler receives that
generic error instead of the original chunk failure.

## Register the adapter

Register the adapter before `app.use(router)` starts the initial browser
navigation. Use the returned cleanup when disposing of the app or during test
teardown.

```ts
import { createApp } from "vue"
import { createRouter, createWebHistory } from "vue-router"
import type { ChunkReloadOptions } from "chunk-reload"
import { installVueRouterChunkReload } from "chunk-reload/vue"
import App from "./App.vue"

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/settings", component: () => import("./views/SettingsView.vue") },
  ],
})

const options: ChunkReloadOptions = {
  match: (error) =>
    error instanceof Error && error.name === "LazyRouteImportError",
  onBeforeReload({ nextDeployId }) {
    console.info("Reloading after a route chunk failed", nextDeployId)
  },
}

const stop = installVueRouterChunkReload(router, options)
const app = createApp(App).use(router)
app.mount("#app")

export function unmount() {
  stop()
  app.unmount()
}
```

`match(error)` recognizes an additional app-specific error, such as the example
name above if your app wraps import failures. The built-in detector still
handles standard chunk errors. `onBeforeReload` runs synchronously before the
adapter reloads, after the guard allows it, and receives the error and both
deploy IDs. Call `stop()` more than once safely. It removes only this adapter's
router handler.

The router adapter and global listeners share the same `sessionStorage` guard.
If either has already requested a reload in the tab session, a later failure
handled by either path will not trigger another one. If storage is unavailable,
the adapter skips the reload.

## Use with SSR and build plugins

Importing and calling `installVueRouterChunkReload` on the server is safe.
When `window` is undefined, it returns a no-op cleanup without subscribing to
router errors. The example uses browser history and mounts to the DOM, so use
that setup in the client entry. For a shared router factory, use Vue Router's
memory history on the server and register the adapter on the client before
initial navigation.

For client production builds, the [Vite plugin](vite-plugin.md) and
[Webpack and Rspack plugin](webpack-plugin.md) can inject a deploy ID and install
the global listeners. Keep the router adapter for failures caught by Vue Router.
The plugin-installed listeners cover failures outside router navigation and
share the adapter's reload guard. If you already install global listeners
manually, use the plugin's `install: false` option to inject only the deploy ID
into generated HTML.
