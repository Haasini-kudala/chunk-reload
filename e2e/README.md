# Post-deploy chunk reload in Chromium

From the repository root, with Node.js 22.12 or newer:

```sh
npm ci
cd e2e
npm ci
npx playwright install chromium
npm test
```

On Linux, use `npx playwright install --with-deps chromium` if system libraries
are missing. Leave port 4173 free for the local Vite preview server.

The fixture builds the local `chunk-reload` package and bundles an app with
a separate lazy chunk. Each test opens a fresh browser context. Playwright
intercepts just the lazy chunk: a 404 or a 200 HTML response on the initial
visit must recover on one reload, while a persistent 404 must reach the app's
error handler instead of reloading again. No browser dependencies are needed
for the root `npm test`.

`react-recovery.spec.js` runs a local React fixture from `react-app/` on the
same Vite preview server. A 404 from a `React.lazy` import triggers one reload
through `ChunkReloadBoundary` from `chunk-reload/react`. The second document
must render the lazy component or, for a persistent 404, the boundary fallback.

The Webpack fixture builds production bundles with `chunk-reload/webpack` and
`html-webpack-plugin`, then switches a local server from one output directory
to the other. It checks the actual 404, the one reload and successful retry,
and separately tests a chunk missing from the same deploy on both attempts.

The esbuild fixture builds two code-split production bundles with
`chunk-reload/esbuild`, then switches a local server from one output
directory to the other. It checks the stale hashed chunk's 404, the one
reload into the new deploy ID and successful retry, and separately tests a
chunk missing from the same deploy on both attempts.

The Vite deploy-swap fixture builds two real production bundles using
`chunk-reload/vite`, then switches the local server's document root. It verifies
the stale hashed chunk's 404 and `vite:preloadError`, one reload into the new
deploy ID, a successful retry, one fresh reload when a later miss happens on the
new deploy ID, and then a persistent miss on that same deploy that reaches the
app's error handler without reloading again.

`chunk-reload.spec.js` also covers multi-deploy transitions with injected
`<meta name="deploy-id">` values (deploy-1 to deploy-2 to deploy-3), confirms an
unchanged deploy ID still blocks a second reload, and checks that a v1 to v2 to
v1 blue/green ping-pong stops after two reloads.

The Service Worker fixture opens cached HTML, makes its old lazy chunk return
404, and stages a new worker in the waiting state. It verifies that
`chunk-reload/sw` checks for updates, sends `SKIP_WAITING`, and reloads into the
new deploy. The activated worker serves the new chunk from its cache. One later
miss on the new deploy allows a fresh update check and reload. If the miss
persists on that deploy, it reaches the page without another check or reload.
