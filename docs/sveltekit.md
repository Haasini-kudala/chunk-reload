# Recover a stale chunk in SvelteKit

A tab opened before a deployment can still reference a lazy route chunk that no
longer exists. Use the client hooks to try one reload and leave ordinary route
errors to SvelteKit.

## Wire the client hooks

Run `npm install chunk-reload`, then add this to `src/hooks.client.ts` (SvelteKit
2.10 or later):

```ts
import { createSvelteKitHooks } from "chunk-reload/svelte"

export const { init, handleError } = createSvelteKitHooks()
```

`init` listens for `vite:preloadError`; `handleError` checks errors reported by
client navigation. Both use the same `sessionStorage` key (`chunk-reload:once`
by default). Whichever path reloads first sets the guard for the other, even
after the page reloads. Set `storageKey` on the factory if multiple apps share
an origin. Don't also import `chunk-reload/install`.

Creating the hooks doesn't touch the browser. Without a `window`, `init()`
does nothing and `reloadOnError()` returns false. Keep the exports in the
client hooks file, not `hooks.server.ts`.

## Keep your existing error handling

If you already have an `init` hook, call the adapter's `init()` inside it.
Pass an existing error handler as `{ handleError: yourHandler }` to keep its
return value when no reload happens. The adapter's own handler returns nothing
when it triggers a reload. If your `App.Error` has required fields, call
`reloadOnError(input)` instead so **your hook** chooses the return value on
both paths. For example, for an app with a required `code: string` field:

```ts
// src/hooks.client.ts (SvelteKit 3)
import type { HandleClientError } from "@sveltejs/kit/hooks"
import { createSvelteKitHooks } from "chunk-reload/svelte"

const recovery = createSvelteKitHooks({ storageKey: "storefront:chunk-reload" })
export const init = recovery.init

export const handleError: HandleClientError = (input) => {
  if (recovery.reloadOnError(input)) {
    return { code: "RELOADING", message: "Refreshing this page…" }
  }
  // Keep your application's normal reporting and error response here.
  return { code: "PAGE_ERROR", message: "Could not display this page." }
}
```

On SvelteKit 2, import `HandleClientError` from `@sveltejs/kit` instead.
SvelteKit 3 identifies expected HTTP errors with a `kind` other than
`"unknown"`. These go straight to your handler, even if their message looks
like a chunk failure. An unrelated exception, an already-used guard, or
unavailable session storage also leaves normal error handling in charge.

## Identify the deployment

If you want the recovery record to identify the build, put a stable release ID
in the head of `src/app.html`. Have your release process supply the real value
in place of the example:

```html
<meta name="deploy-id" content="release-42">
```

Alternatively, set `window.__CHUNK_RELOAD_DEPLOY_ID` in the client before
calling `init()`. A non-empty meta tag takes precedence. You can reuse the
release identifier you give SvelteKit (`kit.version.name` in SvelteKit 2, or
`version.name` in the `sveltekit(...)` Vite plugin options in SvelteKit 3).
That setting alone does not put the ID in either place. The ID records which
build was running; a new non-empty ID allows one fresh reload, and the same ID
never reloads twice in that tab.

The [Vite plugin](vite-plugin.md) injects metadata into Vite-built HTML, not
server-rendered SvelteKit documents. If your build uses that HTML
transform, set `install: false` to keep the hooks as your only listener and
check the served page for the tag. Otherwise use the rendered meta tag or the
client global above.

## Try it on a test deployment

1. Open release A in a fresh tab. Leave a lazy route unvisited and avoid
   preloading it by hovering over its link.
2. Publish release B at the same origin, changing that route's chunk and
   removing the old asset **on staging only**. From the still-open tab, navigate
   to the route. With the network log preserved, look for the failed old chunk
   and a document reload that fetches B. The configured session storage key
   should now contain `1`.
3. In the same tab, reproduce a matching failure again, for example by
   blocking another unvisited route's chunk in DevTools. The guard should
   remain set; the adapter should not request another reload. To distinguish
   it from SvelteKit's own navigation, log from the factory's `onBeforeReload` callback with
   the console log preserved. Only the first failure should run that callback.
