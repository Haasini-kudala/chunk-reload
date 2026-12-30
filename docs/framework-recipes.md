# Framework recipes

Install the listener once per app. Use either `import "chunk-reload/install"` or `installChunkReload()`.

If a framework catches a failed lazy import before it reaches the global listener,
see [forwarding caught chunk errors](caught-errors.md) for React, Vue Router, and Angular recipes.

## Next.js

Both routers can use the same `components/ChunkReloadListener.tsx`. To record a deploy ID, set `NEXT_PUBLIC_BUILD_ID` to your build ID or commit SHA before running `next build`.

```tsx
"use client"

import { useEffect } from "react"
import { installChunkReload } from "chunk-reload"

export function ChunkReloadListener() {
  useEffect(() => {
    const buildId = process.env.NEXT_PUBLIC_BUILD_ID
    if (buildId) window.__CHUNK_RELOAD_DEPLOY_ID = buildId
    return installChunkReload()
  }, [])

  return null
}
```

The effect runs only in the browser. React calls the returned uninstall function on unmount.

### App Router

Render the listener in `app/layout.tsx`. The layout can stay a Server Component.

```tsx
import type { ReactNode } from "react"
import { ChunkReloadListener } from "../components/ChunkReloadListener"

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ChunkReloadListener />
        {children}
      </body>
    </html>
  )
}
```

### Pages Router

Render the listener alongside the page in `pages/_app.tsx`.

```tsx
import type { AppProps } from "next/app"
import { ChunkReloadListener } from "../components/ChunkReloadListener"

export default function App({ Component, pageProps }: AppProps) {
  return (
    <>
      <ChunkReloadListener />
      <Component {...pageProps} />
    </>
  )
}
```

## TanStack Router

Add `import "chunk-reload/install"` at the top of your client entry, then forward
the errors the router catches:

```tsx
import { createRouter } from "@tanstack/react-router"
import { handleTanStackRouterChunkError } from "chunk-reload/tanstack-router"

const router = createRouter({
  routeTree,
  defaultErrorComponent: () => <p>Something went wrong.</p>,
  defaultOnCatch: (error) => {
    if (!handleTanStackRouterChunkError(error)) console.error(error)
  },
})
```

The router only calls `defaultOnCatch` for routes that have an error component, so
set `defaultErrorComponent` too. A route with its own `onCatch` replaces the
default. Call the helper there as well.

Components loaded with `lazyRouteComponent` or automatic code splitting already get
one reload from TanStack Router when the module is missing. The helper does not add
a second reload for the same module. It covers what the router leaves to the error
component, such as `route.lazy()` files, imports inside loaders, CSS preload errors
and webpack or Rspack chunks.

## Vue 3

Add this import at the top of `src/main.ts` or your client entry if you use SSR.

```ts
import "chunk-reload/install"
```

For lazy-loaded route components, Vue Router 4+ catches errors before they reach
the global listeners. Install the router adapter alongside the global installer,
before `app.use(router)` starts the initial navigation:

```ts
import { installVueRouterChunkReload } from "chunk-reload/vue"

const stop = installVueRouterChunkReload(router)
app.use(router)
```

The adapter accepts the same options, including `onBeforeReload`, and shares the
one-reload-per-tab guard. Call `stop()` when disposing of the router. It ignores
unrelated navigation errors unless explicitly matched by the optional `match`
callback, and does nothing in SSR.

## Nuxt

Create `app/plugins/chunk-reload.client.ts` (Nuxt 4) or `plugins/chunk-reload.client.ts` (Nuxt 3). The `.client.ts` suffix keeps the plugin out of SSR.

```ts
import { installChunkReload } from "chunk-reload"
import { installNuxtChunkReload } from "chunk-reload/nuxt"

export default defineNuxtPlugin((nuxtApp) => {
  installChunkReload()
  installNuxtChunkReload(nuxtApp)
})
```

Nuxt calls its `app:chunkError` hook for lazy route and component chunks that fail to
load. Its default setting also reloads failed navigations on its own, outside the
one-reload guard. Turn that off in `nuxt.config.ts` so only chunk-reload reloads:

```ts
export default defineNuxtConfig({
  experimental: { emitRouteChunkError: "manual" },
})
```

Do not set `emitRouteChunkError` to `false`, since Nuxt then stops calling the hook.
`installNuxtChunkReload` accepts the same options as the global installer, does nothing
in SSR, and returns a function that removes the hook.

## SvelteKit

In `src/hooks.client.ts`, prefer the SvelteKit adapter (SvelteKit 2.10 or later)
instead of a separate global installer:

```ts
import { createSvelteKitHooks } from "chunk-reload/svelte"

export const { init, handleError } = createSvelteKitHooks()
```

See the [SvelteKit guide](sveltekit.md) for composing existing hooks,
`reloadOnError`, and deploy IDs.

## Angular

In `src/main.ts`, call the installer before your existing `bootstrapApplication()` call.

```ts
import { installChunkReload } from "chunk-reload"

installChunkReload()
```

For lazy-import errors Angular sends to its `ErrorHandler` instead of the
global listeners, register the opt-in adapter in your existing providers:

```ts
import { ErrorHandler, type ApplicationConfig } from "@angular/core"
import { createAngularChunkErrorHandler } from "chunk-reload/angular"

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: ErrorHandler, useFactory: () => createAngularChunkErrorHandler() },
  ],
}
```

The adapter unwraps Zone.js promise rejections and uses the same detector,
`match`, `onBeforeReload` and per-tab guard as the global installer. When no
reload happens (including on the server or with blocked storage), it logs the
original error. To preserve an existing reporting service, pass
`{ onError: error => reporter.handleError(error) }` to the factory rather than
registering two providers for the same token.

The adapter uses only the structural `ErrorHandler` interface and does not
import Angular. It has been exercised with Angular 16 and 22; the optional
peer does not impose an Angular version on apps using only the core package.
