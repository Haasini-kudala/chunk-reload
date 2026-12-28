# chunk-reload

After a deploy, a browser tab whose JavaScript chunk 404s reloads once and picks up the new build.

People already search for this: `ChunkLoadError: Loading chunk`.

## Install

```sh
npm install chunk-reload
```

```ts
import "chunk-reload/install"
```

### Vite production builds

With Vite 5 or newer, the optional plugin can add the deploy ID and install the listener
from your Vite config instead of requiring edits to the client entry or HTML:

```ts
import { defineConfig } from "vite"
import { chunkReloadPlugin } from "chunk-reload/vite"

export default defineConfig({
  plugins: [chunkReloadPlugin()],
})
```

The plugin only runs for client production builds that process HTML. It does
not run in dev, library builds without HTML, or SSR builds. For SSR apps that
render their own HTML, keep the manual client import and deploy ID setup below.

- `deployId`: use a non-blank ID such as a commit SHA or release ID. If omitted,
  a stable fingerprint is derived from the emitted JS and assets. Supply a
  release ID if HTML-only changes should get a distinct ID.
- `install: false`: only inject the meta tag; keep your manual client installer.
- `enabled: false`: inject neither the meta tag nor the installer.

Remove the manual meta tag when switching to the plugin (and remove the manual
installer unless using `install: false`). The Vite integration adds no runtime
dependency to the core package.

See the [Vite plugin guide](docs/vite-plugin.md) for deploy ID selection and migration from manual setup.

### Webpack 5 and Rspack client builds

Add the plugin to your client config alongside `html-webpack-plugin` 5
or Rspack's built-in `HtmlRspackPlugin`:

```ts
import HtmlWebpackPlugin from "html-webpack-plugin"
import { chunkReloadWebpackPlugin } from "chunk-reload/webpack"

export default {
  plugins: [new HtmlWebpackPlugin({ cache: false }), chunkReloadWebpackPlugin()],
}
```

For Rspack, use the named plugin from `chunk-reload/rspack`:

```ts
import { HtmlRspackPlugin } from "@rspack/core"
import { ChunkReloadRspackPlugin } from "chunk-reload/rspack"

export default {
  plugins: [new HtmlRspackPlugin(), new ChunkReloadRspackPlugin()],
}
```

The plugin prepends `chunk-reload/install` to each entry and adds a
`deploy-id` meta tag to generated pages. Remove the corresponding manual
setup. Without an HTML plugin, only the installer is added.

Use one runtime per page. If several entries run together, set
`optimization: { runtimeChunk: "single" }` so they share the installer.
Independent runtimes each register listeners. If you need separate runtimes,
use `install: false` and import `chunk-reload/install` in just one entry per page.
That entry must run before every other application entry on the page.

Keep `cache: false` on HtmlWebpackPlugin in watch mode so it regenerates
the tag when the compilation hash changes but the asset names stay the same.
Pass `{ deployId: "release-42" }` to override the compilation hash, for
example for HTML-only releases. Use `install: false` to keep your own
installer or `enabled: false` to disable both changes.

See the [Webpack plugin guide](docs/webpack-plugin.md) for shared configuration and the [Rspack plugin guide](docs/rspack-plugin.md) for a local deploy-swap check.

### esbuild client builds

Add the plugin to the options of your browser build:

```ts
import * as esbuild from "esbuild"
import { chunkReloadEsbuildPlugin } from "chunk-reload/esbuild"

await esbuild.build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  splitting: true,
  format: "esm",
  outdir: "dist",
  plugins: [chunkReloadEsbuildPlugin()],
})
```

The plugin adds `chunk-reload/install` to the build and sets
`window.__CHUNK_RELOAD_DEPLOY_ID`, so your HTML needs no meta tag. A
`deploy-id` meta tag that is still on the page takes precedence. The plugin
does nothing in builds without `bundle: true` or for another `platform`,
such as `node`.

- `deployId`: use a non-blank ID such as a commit SHA or release ID. If omitted,
  the ID is a stable fingerprint of the emitted files. Getting it bundles your app
  a second time in memory, so set `deployId` if that is slow or if another plugin
  must run only once.
- `install: false`: only set the deploy ID; keep your manual client installer.
- `enabled: false`: change nothing.

The plugin supports esbuild 0.17 and newer, which stays an optional peer dependency.

See the [esbuild plugin guide](docs/esbuild-plugin.md) to configure a custom listener and verify recovery in a built app.

### Proactive version polling (`chunk-reload/version`)

To show a soft update banner before a user hits a stale chunk 404, import `startVersionCheck` from `chunk-reload/version`:

```ts
import { startVersionCheck } from "chunk-reload/version"

const stop = startVersionCheck({
  url: "/version.json",
  intervalMs: 60_000,
  onUpdateAvailable: ({ current, latest }) => {
    console.log(`New deploy available: ${current} -> ${latest}`)
  },
})
```

Polling uses `fetch(url, { cache: "no-store" })`, reads `deployId` or `version` from JSON (falling back to `ETag` when the baseline also comes from `ETag`), pauses while the tab is hidden, ignores transient network errors, and returns a `stop()` cleanup function.

See the [version polling guide](docs/version.md) for deployment setup, caching and an update banner.

### Service Worker and Workbox recovery (`chunk-reload/sw`)

If your app uses a Service Worker that may hold a stale `index.html` or precache manifest, use `installServiceWorkerChunkReload` from `chunk-reload/sw` so active registrations check for updates and message any waiting worker (`{ type: "SKIP_WAITING" }` by default) before the single guarded reload:

```ts
import { installServiceWorkerChunkReload } from "chunk-reload/sw"

const uninstall = installServiceWorkerChunkReload()
```

It safely no-ops in SSR or browsers without `navigator.serviceWorker`, ignores rejected `getRegistrations()` / `update()` calls, and preserves the one-reload `sessionStorage` guard.

See the [Service Worker recovery guide](docs/sw.md) for options, `updateServiceWorkers`, and the matching Workbox / `vite-plugin-pwa` worker message listener.

### Next.js router errors (`chunk-reload/next`)

A router can catch chunk failures before a global listener sees them. In the
**App Router**, forward the error from a client effect in `app/error.tsx`:

```tsx
"use client"
import { useEffect } from "react"
import { handleNextChunkError } from "chunk-reload/next"

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { handleNextChunkError(error) }, [error])
  return <button onClick={reset}>Try again</button>
}
```

For `app/global-error.tsx`, use the same effect but wrap your fallback in
`<html><body>…</body></html>`. Keep the normal fallback: unrelated errors, blocked
storage and repeated failures do not trigger a reload.

In the **Pages Router**, subscribe to `routeChangeError` in `pages/_app.tsx`:

```tsx
import { useEffect } from "react"
import type { AppProps } from "next/app"
import { useRouter } from "next/router"
import { installNextRouterChunkReload } from "chunk-reload/next"

export default function App({ Component, pageProps }: AppProps) {
  const { events } = useRouter()
  useEffect(() => installNextRouterChunkReload(events), [events])
  return <Component {...pageProps} />
}
```

Both helpers share the global installer's one-reload guard and accept its
`match` and `onBeforeReload` options. Cancelled Pages Router navigations are
ignored. The adapter does not import Next.js or React at runtime. The examples
were tested with Next.js 13.4 and 16.5. Next.js is an optional peer; older
Next.js projects can continue using the core package without this adapter.

See the [Next.js recovery guide](docs/nextjs.md) for both routers, deploy IDs, and recovery testing.

### Nuxt 3 and 4 (`chunk-reload/nuxt`)

Nuxt reports failed lazy routes and components through its `app:chunkError` hook. Connect it in `app/plugins/chunk-reload.client.ts` (Nuxt 4) or `plugins/chunk-reload.client.ts` (Nuxt 3):

```ts
import { installNuxtChunkReload } from "chunk-reload/nuxt"

export default defineNuxtPlugin((nuxtApp) => {
  installNuxtChunkReload(nuxtApp)
})
```

By default Nuxt also reloads failed navigations itself. Hand that job to chunk-reload in `nuxt.config.ts`:

```ts
export default defineNuxtConfig({
  experimental: { emitRouteChunkError: "manual" },
})
```

The helper shares the one-reload guard and options of the global installer and returns a cleanup function. It adds no dependencies. See the [Nuxt recipe](docs/framework-recipes.md#nuxt).

See the [Nuxt guide](docs/nuxt.md) for options, deploy IDs and testing recovery on a staging deployment.

### Bundler setup

Import it once at the top of your client entry point:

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

### Vue Router

Vue Router catches lazy-route errors itself. Register the optional adapter before
the router starts its initial navigation:

```ts
import { installVueRouterChunkReload } from "chunk-reload/vue"

const stop = installVueRouterChunkReload(router)
```

It shares the same one-reload guard and options as the global installer. Call
`stop()` to remove the router handler. The adapter adds no runtime dependencies.

See the [Vue Router guide](docs/vue.md) for lazy routes, cleanup and build plugins.

### Angular ErrorHandler

For errors Angular catches before they reach the global listeners, register
`createAngularChunkErrorHandler()` from `chunk-reload/angular` as an
`ErrorHandler` provider. It shares the one-reload guard and passes unrecovered
errors to `onError` (defaults to `console.error`). See the
[Angular guide](docs/angular.md) for standalone and NgModule setup, deploy
IDs, SSR and recovery testing.

See the [framework recipes](docs/framework-recipes.md) for Next.js, Vue 3, Nuxt, SvelteKit and Angular.

### Astro

See the [Astro guide](docs/astro.md) for delayed island hydration, `ClientRouter` navigation and testing a deploy swap.

### SvelteKit

In `src/hooks.client.ts`, export both hooks (SvelteKit 2.10 or later):

```ts
import { createSvelteKitHooks } from "chunk-reload/svelte"

export const { init, handleError } = createSvelteKitHooks()
```

`init` listens for Vite preload errors and `handleError` catches chunk failures
during navigation. Both share the same one-reload guard; no separate global
installer is needed. If you already have an error hook, pass it as
`{ handleError: yourHandler }` to keep its normal behavior when the adapter
does not reload. If you already have an `init` hook, call the returned `init()`
from it. The adapter also accepts `match`, `onBeforeReload` and `storageKey`.

The ready-made `handleError` returns nothing while a reload is underway.
If your SvelteKit app requires extra fields in `App.Error`, use the lower-level
`reloadOnError(input)` to return your app's required shape even during recovery:

```ts
import { createSvelteKitHooks } from "chunk-reload/svelte"
import type { HandleClientError } from "@sveltejs/kit/hooks" // SvelteKit 3

const hooks = createSvelteKitHooks()
export const init = hooks.init
export const handleError: HandleClientError = (input) => {
  if (hooks.reloadOnError(input)) {
    return { incident: "chunk-reload", message: "Reloading" }
  }
  return { incident: "app-error", message: "Something went wrong" }
}
```

On SvelteKit 2, import the hook type from `@sveltejs/kit` instead.

See the [SvelteKit guide](docs/sveltekit.md) for deploy IDs, composing client hooks, and testing recovery across releases.

### React Router

React Router v6 and v7 catch lazy route failures and surface them through `useRouteError()`. Call `handleRouteChunkError` from `chunk-reload/react-router` in your route `errorElement` to run the same one-reload guard and `onBeforeReload` hook. It accepts wrapped route errors, ignores non-chunk errors such as 404 responses so normal error UI still renders, and is a no-op during SSR.

```tsx
import { useEffect } from "react"
import { useRouteError } from "react-router"
import { handleRouteChunkError } from "chunk-reload/react-router"

export function RouteError() {
  const error = useRouteError()
  useEffect(() => {
    handleRouteChunkError(error)
  }, [error])
  return <p>Something went wrong.</p>
}
```

See the [React Router guide](docs/react-router.md) for a full `createBrowserRouter` example, options and which errors reload.

The adapter adds no runtime dependencies.

### TanStack Router

TanStack Router renders its error component for a failed lazy import, so the global listeners may not see it. Pass the error from `defaultOnCatch` to `handleTanStackRouterChunkError`:

```tsx
import { createRouter } from "@tanstack/react-router"
import { handleTanStackRouterChunkError } from "chunk-reload/tanstack-router"

const router = createRouter({
  routeTree,
  defaultErrorComponent: () => <p>Something went wrong.</p>,
  defaultOnCatch: (error) => {
    handleTanStackRouterChunkError(error)
  },
})
```

It returns `true` when it reloads the tab, and shares the one-reload guard and options of the global installer. See the [TanStack Router recipe](docs/framework-recipes.md#tanstack-router). The adapter adds no dependencies.

See the [TanStack Router guide](docs/tanstack-router.md) for router-wide and route-specific handling, options, and staging recovery tests.

### React helpers

`chunk-reload/react` needs React 18 or newer. `react` is an optional peer dependency, so the core package and `chunk-reload/install` still have no dependencies.

`useChunkReload(options?)` installs the listener when the component mounts and removes it on unmount. It takes the same options as `installChunkReload` and returns a function that uninstalls early. It does nothing during server rendering.

```tsx
import { useChunkReload } from "chunk-reload/react"

export function App() {
  useChunkReload()
  return <Routes />
}
```

`ChunkReloadBoundary` is an error boundary for `React.lazy()` chunk failures that React catches during rendering. A matching error runs the same one-reload guard as the global listener. A reload that already ran, a blocked `sessionStorage`, or an unrelated error never reloads again and renders `fallback` instead.

```tsx
import { lazy, Suspense } from "react"
import { ChunkReloadBoundary } from "chunk-reload/react"

const Settings = lazy(() => import("./Settings"))

<ChunkReloadBoundary fallback={(error) => <p>Could not load this page. Please refresh.</p>}>
  <Suspense fallback={null}>
    <Settings />
  </Suspense>
</ChunkReloadBoundary>
```

Props:

- `fallback`: a node, or a function that receives the error. If omitted, the error is rethrown to the next boundary.
- `match`: the same custom check as `installChunkReload({ match })`.
- `deployId`: record this value as the next deploy ID instead of the meta tag or `window.__CHUNK_RELOAD_DEPLOY_ID`.
- `storageKey`: use another `sessionStorage` key for the one-reload guard. The default is `chunk-reload:once`.

While a reload is starting, the boundary renders nothing.

See the [React guide](docs/react.md) for Strict Mode, lazy route recovery and deploy IDs.

Common error messages this handles:
- `TypeError: Failed to fetch dynamically imported module`
- `TypeError: error loading dynamically imported module`
- `ChunkLoadError: Loading chunk`
- `Loading CSS chunk`
- `Failed to load chunk`
- `Importing a module script failed`
- `Unable to preload CSS for`

For app-specific errors, call the installer directly in place of the import above:

```ts
import { installChunkReload } from "chunk-reload"

installChunkReload({
  match: (error) => error instanceof Error && error.message === "App loader: bundle missing",
})
```

`match` runs only when built-in detection misses an error. Returning `true` uses the same one-reload guard. If `match` throws, the error is ignored.

To run synchronous cleanup or save local state right before the reload, pass `onBeforeReload`:

```ts
installChunkReload({
  onBeforeReload: ({ error, previousDeployId, nextDeployId }) => {
    localStorage.setItem("last-reload", JSON.stringify({ previousDeployId, nextDeployId }))
  },
})
```

`onBeforeReload` runs once after the sessionStorage guard is written and right before `location.reload()`. If it throws, the error is ignored and the reload still runs.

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

## Where it runs

The code lives in the frontend bundle only. It is not a backend. You can set an optional static meta tag `name="deploy-id"`, or set `window.__CHUNK_RELOAD_DEPLOY_ID`. When both are present and non-blank, the `<meta name="deploy-id">` tag takes precedence. There is no database.

```html
<meta name="deploy-id" content="2026-12-16.1" />
```

```ts
// Fallback when no non-blank meta tag is set:
window.__CHUNK_RELOAD_DEPLOY_ID = "2026-12-16.2"
```

After a reload, read the recorded `{ previous, next }` deploy transition safely with `readDeployTransition()`:

```ts
import { readDeployTransition } from "chunk-reload"

const transition = readDeployTransition()
if (transition) {
  console.log("Reloaded from", transition.previous, "to", transition.next)
}
```

It returns `null` safely in SSR, when `sessionStorage` is blocked or missing, or when the stored entry is absent or invalid.

Before reloading, the listener writes a JSON object with shape `{"previous": string | null, "next": string | null}` to `sessionStorage` under `chunk-reload:deploy`:

```ts
const deploy = JSON.parse(sessionStorage.getItem("chunk-reload:deploy") ?? "null")
// e.g. { previous: "2026-12-16.1", next: "2026-12-16.2" }
```

## Start

The listener is an afternoon. To run the demo:

```bash
cd demo
npm install
npm run dev
```

Click "Simulate missing chunk". The page reloads once.

## v0

v0 listens for a failed chunk and reloads one time. It does not add telemetry; the Vite plugin is opt-in.

One reload covers a tab that is one deploy behind. A later deploy with a new
deploy ID allows one fresh reload; the same ID never reloads twice in that tab,
and a missing deploy ID keeps the classic one-reload-per-tab rule.

## Behavior

- sessionStorage key: `chunk-reload:once` (set to `1` before the reload)
- Listens for `error`, `unhandledrejection`, and `vite:preloadError`
- Reloads for these chunk-load failures:
  - **webpack:** error name `ChunkLoadError` or a message containing `Loading chunk`.
  - **webpack CSS chunks:** a message containing `Loading CSS chunk` (mini-css-extract-plugin)
    or `Loading css chunk` (built-in CSS loading).
  - **Turbopack / Next.js:** a message containing `Failed to load chunk`.
  - **Vite and other native dynamic imports:** a browser message containing
    `Failed to fetch dynamically imported module`, `error loading dynamically imported module`,
    or `Importing a module script failed`.
  - **Vite CSS preload errors:** a message containing `Unable to preload CSS for`.
- Before reload, stores previous and next deploy ids as JSON in sessionStorage under `chunk-reload:deploy`
- If `chunk-reload:once` is already set, it does not reload again unless the
  current deploy ID is non-empty and not already recorded in `chunk-reload:seen`
  (one reload per new deploy ID; never twice for the same ID)
- `chunk-reload:seen` stores a short JSON array of deploy IDs already reloaded
  for in this tab (capped at 10)
- If `window` is missing (SSR), `installChunkReload` returns a no-op function without attaching listeners
- `installChunkReload()` returns an uninstall function that removes the three listeners so it can be cleanly detached or reinstalled
- The matched message substrings are re-exported from the package root as read-only `CHUNK_LOAD_MESSAGES`
- `isChunkLoadFailure` unwraps nested `error`, `reason`, and `payload` properties (one level) and walks `cause` chains safely against cycles
- On `vite:preloadError`, `event.preventDefault()` is called only when a reload is triggered

## First session

1. At the repo root, run `npm install`.
2. Run `npm run build`.
3. Change into the demo with `cd demo`.
4. Run `npm install`.
5. Run `npm run dev`.
6. Open the local page Vite prints.
7. Click "Simulate missing chunk" once.
8. Confirm the page reloads and the line shows `Reload flag:` plus a value.
9. Click the button again and confirm the page does not reload.
10. Read `src/install.ts`.

## Related package

If a deploy serves a module script with a `text/html` or other unexpected MIME type (`Failed to load module script: Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of "text/html"`), see the sister zero-dependency package [module-script-html](https://github.com/jeeem/module-script-html) and its open issues at https://github.com/jeeem/module-script-html/issues.

## Contributing

Issues and pull requests are welcome at https://github.com/jeeem/chunk-reload.

Run `npm test`. Keep the one-reload behavior. A pull request should say what changed and how it was tested.

Coding agents should follow the same rules in [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

If you find this package useful, please star the repo on GitHub.

See the [chunk-load error reference](docs/error-reference.md) for example messages, event paths and default matches.

See the [troubleshooting guide](docs/troubleshooting.md) for private browsing,
Safari bfcache, and how to test recovery locally.

See the [CDN and web server caching guide](docs/cdn-caching.md) for recommended `Cache-Control` headers and SPA fallback snippets.

See the [error monitoring guide](docs/error-monitoring.md) for logging recovered chunk errors with your own logger.

See the [bfcache, stale tabs, and Service Worker caches guide](docs/bfcache-and-service-workers.md) for why a single reload can still leave a tab on stale chunks and how to configure caching so it recovers.

See the [Content Security Policy (CSP) guide](docs/csp.md) for running `chunk-reload` and its Vite, Webpack, and Rspack plugins under strict `script-src 'self'` policies.
