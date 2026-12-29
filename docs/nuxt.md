# Recover a stale chunk in Nuxt

A tab opened before a deployment can ask for a page or component chunk that no
longer exists. Nuxt reports that failure through its `app:chunkError` hook.
`chunk-reload/nuxt` listens there and gives the tab one reload. The helper
shares the one-reload guard and options of the global installer, returns a
cleanup function, and adds no dependencies.

The examples were type-checked and built with Nuxt 4.7.1 and 3.21.11.

## Register the plugin

Run `npm install chunk-reload`, then create `app/plugins/chunk-reload.client.ts`
(Nuxt 4) or `plugins/chunk-reload.client.ts` (Nuxt 3):

```ts
import { installNuxtChunkReload } from "chunk-reload/nuxt"

export default defineNuxtPlugin((nuxtApp) => {
  installNuxtChunkReload(nuxtApp)
})
```

By default, Nuxt also reloads failed navigations itself. That reload has its own
guard, which blocks a repeat on the same path for only 10 seconds. Turn it off in
`nuxt.config.ts` so that a missing chunk gets one reload per tab:

```ts
export default defineNuxtConfig({
  experimental: { emitRouteChunkError: "manual" },
})
```

`"manual"` keeps the hook. Don't use `false`, which stops Nuxt from calling it.
`"manual"` also turns off Nuxt's reload on the next navigation after it notices a
new build. To react to new builds before a chunk fails, use Nuxt's
`app:manifest:update` hook or the [version check](version.md).

## Cleanup and SSR

`installNuxtChunkReload` returns a function that removes the hook. You can call it
more than once, and it doesn't clear the one-reload guard. Most apps never need
it, because the plugin lives as long as the page.

The `.client.ts` suffix keeps the plugin out of the server bundle. If you call the
helper from a shared plugin instead, it does nothing on the server: without a
`window` it adds no hook and returns an empty cleanup function.

## Pass options

The second argument takes the same `ChunkReloadOptions` as `installChunkReload`:

```ts
import type { ChunkReloadOptions } from "chunk-reload"
import { installNuxtChunkReload } from "chunk-reload/nuxt"

const options: ChunkReloadOptions = {
  match: (error) => error instanceof Error && error.name === "WidgetLoadError",
  onBeforeReload({ previousDeployId, nextDeployId }) {
    console.info("Reloading after a chunk failed", { previousDeployId, nextDeployId })
  },
}

export default defineNuxtPlugin((nuxtApp) => {
  installNuxtChunkReload(nuxtApp, options)
})
```

`match` is asked only about errors that Nuxt passes to `app:chunkError` and that the
built-in detector misses. `onBeforeReload` runs synchronously right before the
reload. See the [error monitoring guide](error-monitoring.md) to log a recovery
once the page is back.

## Use one listener, or share the options

The plugin above is enough for lazy pages and components. Don't add
`chunk-reload/install` for those: it listens to the same `vite:preloadError` event
that Nuxt turns into `app:chunkError`.

Add the global installer only if you also want to cover failures that reach the
window as `error` or `unhandledrejection`. Call it in the same plugin with the same
options:

```ts
import { installChunkReload, type ChunkReloadOptions } from "chunk-reload"
import { installNuxtChunkReload } from "chunk-reload/nuxt"

const options: ChunkReloadOptions = {
  onBeforeReload: ({ nextDeployId }) => console.info("Reloading", nextDeployId),
}

export default defineNuxtPlugin((nuxtApp) => {
  installChunkReload(options)
  installNuxtChunkReload(nuxtApp, options)
})
```

Both use the `chunk-reload:once` key in `sessionStorage`, so a failure that reaches
both still reloads the page once. Only the listener that starts the reload runs its
`onBeforeReload`. `import "chunk-reload/install"` takes no options, and a later
`installChunkReload(options)` call doesn't add any to it.

## Identify the deployment

A deploy ID records which build was running. It is optional. A new non-empty ID
allows one fresh reload for that deploy; the same ID never reloads twice in the
tab, and no ID keeps one reload per tab session. Set `DEPLOY_ID` in CI to a
commit SHA or release ID when you run `nuxt build`, and render it as a meta tag
from `nuxt.config.ts`:

```ts
const deployId = process.env.DEPLOY_ID

export default defineNuxtConfig({
  app: {
    head: {
      meta: deployId ? [{ name: "deploy-id", content: deployId }] : [],
    },
  },
  experimental: { emitRouteChunkError: "manual" },
})
```

The value is fixed at build time, so changing the variable on the running server has
no effect. For `nuxt typecheck` to know `process`, install `@types/node` as a dev
dependency.

Or set the window value in the client plugin. This uses the build ID that Nuxt
already has:

```ts
import { installNuxtChunkReload } from "chunk-reload/nuxt"

export default defineNuxtPlugin((nuxtApp) => {
  window.__CHUNK_RELOAD_DEPLOY_ID = useRuntimeConfig().app.buildId
  installNuxtChunkReload(nuxtApp)
})
```

Nuxt generates a new `buildId` for every build. Set the top-level `buildId` in
`nuxt.config.ts` if you want your own release ID there. A nonempty meta tag takes
precedence over the window value.

The [Vite plugin](vite-plugin.md) changes HTML files that Vite builds, not pages
that Nuxt renders, so it isn't a replacement for this setup.

## What the visitor sees

- `location.reload()` loads the address in the address bar. When a link fails, that
  is normally the page the visitor was on, since the address changes only after the
  new page has loaded. They then open the link again.
- `NuxtLink` prefetches page chunks, by default when a link becomes visible. A failed
  prefetch also triggers `app:chunkError`, so the reload can happen before a click.
- If the reload is already used, or `sessionStorage` is blocked, the helper does
  nothing. After a failed link the current page stays open. Use
  `useRouter().onError()` if you want to show a message in that case.

## Try it on a staging deployment

Use a production build. `nuxt dev` doesn't emit `vite:preloadError`.

1. Add `no-prefetch` to a `NuxtLink` for a lazy page, so that its chunk isn't
   loaded early. Deploy release A and open it in a fresh tab. Don't visit that page.
2. Deploy release B with a change to the page, and remove release A's files from
   `/_nuxt/` **on staging only**. Check that the old chunk's URL returns 404, not
   HTML.
3. In the open tab, turn on "Preserve log" in the Network panel and follow the link.
   Look for the failed chunk and one document request that loads release B.
   `sessionStorage.getItem("chunk-reload:once")` should now be `"1"`.
4. Follow the link again. The page from release B should open.
5. To check that it doesn't loop, use a new tab and block the page's chunk in DevTools
   so that it stays missing. The first click reloads the page once. More clicks
   must not reload it, because the guard is already set.

The guard lasts as long as the tab. Use a new tab, or remove `chunk-reload:once`,
before you repeat the test. See [troubleshooting](troubleshooting.md) if the tab
doesn't reload.
