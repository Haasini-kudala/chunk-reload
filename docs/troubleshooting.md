# Troubleshooting

This guide covers the browser-specific questions people ask when adopting
`chunk-reload`: why a tab sometimes reloads only once, what happens when
`sessionStorage` is blocked, how Safari's back/forward cache interacts with a
deploy, and how to verify recovery locally. For logging recovered chunk errors with your own logger, see the [error monitoring guide](error-monitoring.md).

## Why a tab reloads only once per deploy

After a deploy, a tab that is still running the old build may request a hashed
chunk that no longer exists. The listener catches that chunk-load failure and
reloads the page once, so the new HTML and chunks are fetched.

Before reloading, it writes two entries to `sessionStorage`:

- `chunk-reload:deploy` holds a JSON object with the previous and current deploy
  IDs, for example `{"previous":"2026-12-16.1","next":"2026-12-16.2"}`. The
  current ID comes from `<meta name="deploy-id">` or
  `window.__CHUNK_RELOAD_DEPLOY_ID`; if neither is present or the value is blank,
  `next` is `null`.
- `chunk-reload:once` is set to `1`.

If `chunk-reload:once` is already set, later chunk failures are ignored. That is
what prevents an infinite reload loop when the new page also fails to load.

The deploy record is replaced on each reload, but the once flag is not reset by a
new deploy ID. In v0 this means one reload per tab: a tab that already reloaded
once will not auto-reload again for a later deploy while the flag is still set.
To exercise the next deploy in the same tab, clear the key in DevTools
(Application -> Session Storage -> clear `chunk-reload:once`) or reopen the tab.
This is the documented "one reload per tab" behaviour of v0.

## Private browsing and blocked sessionStorage

Some browsers, privacy extensions, or policies block `sessionStorage` or make
`setItem` throw a `SecurityError`. The listeners are still installed, but the
reload path wraps the storage reads and writes in `try`/`catch` and returns
without reloading when storage is unavailable.

The practical result: no reload loop, but also no automatic recovery in that tab.
If the page stays on the old build, check the console for storage errors and use
a browsing context where `sessionStorage` is available, or clear the keys manually
when they exist.

## Safari bfcache and back/forward navigation

Safari can restore a page from the back/forward cache (bfcache) after a deploy.
Restored pages do not re-run their scripts, so the page may still hold old chunk
URLs and old application state.

When the restored page later requests a chunk from the previous deployment and
that request fails, the same error, `unhandledrejection`, and
`vite:preloadError` handlers run the normal reload path. The reload fetches the
current HTML and the new hashed chunks. If the restored page already has the new
chunks, nothing fails and nothing reloads.

The one-reload guard still applies, so a tab that already reloaded once will not
reload again for the same failure.

## Testing recovery locally

If a framework shows its fallback without a reload, it may have caught the error
before the global listener saw it. See [forwarding caught chunk errors](caught-errors.md)
for tested React, Vue Router, and Angular examples.

### With the bundled demo

From the repository root:

```sh
cd demo
npm install
npm run dev
```

Open the local URL Vite prints, then click **Simulate missing chunk**. The page
reloads and the `Reload flag:` line shows `1`. Click the button again and confirm
the page does not reload. The two `sessionStorage` keys are the source of truth
for the guard and the deploy record.

### By blocking a hashed chunk in DevTools

1. Open the app in a browser with the listener installed (the demo or your app).
2. Open DevTools -> Network.
3. Reload once so the current hashed chunk URLs are listed.
4. Right-click a `.js` chunk request from the old build and choose **Block request URL**.
5. Trigger the lazy-loaded route or navigation that requests that chunk.
6. Confirm the page reloads once and the new chunks load without the blocked URL.

Remove the block (for example clear the blocked-request entry in DevTools, or
reopen the tab) before testing the next deploy, because the one-reload flag
remains set for the tab.
