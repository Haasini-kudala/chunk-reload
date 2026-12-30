# Use chunk-reload with Angular

Angular sends some lazy-route failures to its `ErrorHandler` instead of the
browser's global error events. That happens when a `loadChildren` or
`loadComponent` import rejects after a deploy removed the old chunk, and
Angular catches the rejection before it reaches `window`. The
`chunk-reload/angular` adapter handles those errors with the same one-reload
guard as the global installer. It returns a plain provider value and does not
import `@angular/core` at runtime, so it adds no runtime dependencies.

Keep the global installer for failures outside Angular's error handling, and
add the adapter for the ones Angular catches:

```ts
import { installChunkReload } from "chunk-reload"

installChunkReload()
```

Call it in `src/main.ts` before `bootstrapApplication()`. Both paths share
the same per-tab guard, so a tab still reloads at most once.

## Register the adapter

In a standalone app, register the adapter in `src/app/app.config.ts` alongside
your existing providers:

```ts
import { ErrorHandler, type ApplicationConfig } from "@angular/core"
import { createAngularChunkErrorHandler } from "chunk-reload/angular"

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: ErrorHandler, useFactory: () => createAngularChunkErrorHandler() },
  ],
}
```

In an NgModule app, add the same provider to `src/app/app.module.ts`:

```ts
import { ErrorHandler, NgModule } from "@angular/core"
import { createAngularChunkErrorHandler } from "chunk-reload/angular"

@NgModule({
  providers: [
    { provide: ErrorHandler, useFactory: () => createAngularChunkErrorHandler() },
  ],
})
export class AppModule {}
```

Register only one provider for the `ErrorHandler` token. If you already have
a custom handler or error reporter, forward to it with `onError` instead of
registering two providers.

## Forward errors that do not reload

When recovery reloads the tab, nothing else runs. In every other case the
adapter calls `onError` with the original error Angular received: unrelated
errors, a matching chunk error after the tab's single reload has been spent,
blocked `sessionStorage`, and errors on the server. The default `onError`
logs with `console.error`. Pass your existing reporter to keep your current
reporting behavior:

```ts
export const appConfig: ApplicationConfig = {
  providers: [
    {
      provide: ErrorHandler,
      useFactory: () =>
        createAngularChunkErrorHandler({
          onError: (error) => reporter.handleError(error),
        }),
    },
  ],
}
```

The adapter also accepts the shared `match(error)` and `onBeforeReload`
options. `match` recognizes an additional app-specific error the built-in
detector misses, and `onBeforeReload` runs synchronously just before the
reload, after the one-reload check has passed, receiving the error and the
previous and next deploy IDs.

## Zone.js rejections and wrapped errors

With Zone.js, an unhandled promise rejection reaches `ErrorHandler` wrapped
in an object whose `rejection` property holds the original reason. The
adapter unwraps that property before checking for a chunk failure, so a
failed lazy route still recovers. The detector also follows nested
`Error.cause` chains, which covers routers and loaders that wrap the import
failure in their own error. Zoneless apps need no special setup: errors
arrive unwrapped and are checked directly.

`onError` always receives the error exactly as Angular passed it, wrapper
included, so your reporter sees the same shape it sees today.

## Identify the deployment

Put a stable deploy ID in `src/index.html` so the recovery record can name
the build that was running. Have your release process supply the real value
in place of the example:

```html
<meta name="deploy-id" content="release-42" />
```

Alternatively, set `window.__CHUNK_RELOAD_DEPLOY_ID` before the app starts.
A non-empty meta tag takes precedence over the window global. The ID records
which build was running; a new non-empty ID allows one fresh reload, and the
same ID never reloads twice in that tab.

## Use with SSR

Importing `chunk-reload/angular` and creating the handler on the server is
safe. When `window` is undefined, `handleError` skips browser recovery and
passes the error straight to `onError`, so the same provider can stay in a
shared config used by `@angular/ssr`. Recovery itself only happens in the
browser, where the stale tab and its `sessionStorage` guard live. The global
installer is likewise a no-op on the server.

## Verify recovery on a test deployment

1. Open release A in a fresh tab. Leave a lazy route unvisited and avoid
   preloading it by hovering over its link.
2. Publish release B at the same origin, changing that route's chunk and
   removing the old asset **on staging only**. From the still-open tab,
   navigate to the route. With the network log preserved, look for the
   failed old chunk followed by one document reload that fetches B.
   `sessionStorage.getItem("chunk-reload:once")` should now be `"1"`.
3. In the same tab, trigger a matching failure again, for example by
   blocking the route chunk in DevTools and navigating once more. Confirm
   there is no second reload, the error reaches your `onError` reporter,
   and the app shell and navigation still work.
4. Remove the block and reload manually to confirm the route loads. Clear
   the once flag only when resetting this local test.

Never depend on the reload to make the UI usable: an already-used guard or
unavailable storage leaves the tab on its current screen, so keep a usable
error message and navigation in the app shell. See
[troubleshooting](troubleshooting.md) for private browsing and storage
problems.
