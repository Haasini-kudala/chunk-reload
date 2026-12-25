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

The Webpack fixture builds production bundles with `chunk-reload/webpack` and
`html-webpack-plugin`, then switches a local server from one output directory
to the other. It checks the actual 404, the one reload and successful retry,
and separately tests a chunk missing from the same deploy on both attempts.

The Vite deploy-swap fixture builds two real production bundles using
`chunk-reload/vite`, then switches the local server's document root. It verifies
the stale hashed chunk's 404 and `vite:preloadError`, one reload into the new
deploy ID, a successful retry, and a subsequent genuinely missing chunk
that reaches the app's error handler without reloading again.

The Service Worker fixture opens cached HTML, makes its old lazy chunk return
404, and stages a new worker in the waiting state. It verifies that
`chunk-reload/sw` checks for updates, sends `SKIP_WAITING`, and reloads once.
The activated worker serves the new chunk from its cache. A second chunk
failure reaches the page without another update check or reload.
