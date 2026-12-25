# Content Security Policy (CSP) Guide

`chunk-reload` is designed to work under strict Content Security Policies without `'unsafe-inline'` or `'unsafe-eval'`.

## Core runtime (`chunk-reload` and `chunk-reload/install`)

At runtime, the installer only:

- Registers browser listeners on `window` (`error`, `unhandledrejection`, and `vite:preloadError`).
- Reads `<meta name="deploy-id" content="...">` or `window.__CHUNK_RELOAD_DEPLOY_ID`.
- Reads and writes `sessionStorage` keys (`chunk-reload:once` and `chunk-reload:deploy`).
- Calls `location.reload()` at most once per tab session when a chunk-load error matches.

It does **not** use:

- `eval()`, `new Function()`, or string-based timers.
- Runtime inline `<script>` injection or `innerHTML`.
- External network requests (`fetch`, `XMLHttpRequest`, or third-party scripts).

A strict baseline policy such as the following works out of the box when your application bundles `chunk-reload` as a normal same-origin script:

```http
Content-Security-Policy: default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'
```

### Prefer `<meta name="deploy-id">` over inline scripts

If you pass a deploy ID manually, prefer the meta tag:

```html
<meta name="deploy-id" content="2026-12-16.2" />
```

Because `<meta>` tags do not execute JavaScript, they never require `'unsafe-inline'`, nonces, or hashes. Setting `window.__CHUNK_RELOAD_DEPLOY_ID` inside an inline `<script>` tag requires a CSP nonce or hash (or `'unsafe-inline'`), so avoid it under strict policies.

## Bundler plugins

### Vite (`chunk-reload/vite`)

During `vite build` (client builds only), `chunkReloadPlugin()` makes two HTML transforms:

1. Injects `<meta name="deploy-id" content="...">` at the start of `<head>`. This is a plain meta tag and is always CSP-safe.
2. When `install: true` (the default), adds `<script type="module">import "chunk-reload/install";</script>` during the `pre` phase of `transformIndexHtml`. Vite compiles and bundles this module into an external script file (for example `<script type="module" crossorigin src="/assets/..."></script>`) in the production HTML, so no inline script remains in the built output under `script-src 'self'`.

If a custom HTML pipeline prevents Vite from bundling that module tag into an external asset, or if you prefer explicit entry imports, set `install: false` and import the installer at the top of your client entry file:

```ts
// vite.config.ts
import { chunkReloadPlugin } from "chunk-reload/vite"

export default {
  plugins: [chunkReloadPlugin({ install: false })],
}
```

```ts
// src/main.ts
import "chunk-reload/install"
```

### Webpack 5 and Rspack (`chunk-reload/webpack`)

`chunkReloadWebpackPlugin()` is also CSP-safe by default:

1. When `install: true` (the default), it prepends `"chunk-reload/install"` to each entry's `import` array so the installer is bundled into your normal external JS assets (`script-src 'self'`).
2. When `html-webpack-plugin` 5 or `HtmlRspackPlugin` is present, it injects `<meta name="deploy-id" content="...">` into `<head>`. No inline `<script>` tag is injected.

## Verifying with browser DevTools

Before shipping a strict CSP with `chunk-reload`:

1. Serve a production build with your target `Content-Security-Policy` (or `Content-Security-Policy-Report-Only`) header, including `script-src 'self'`.
2. Open DevTools Console and Network panels, reload the page, and confirm there are no CSP violation errors.
3. Inspect `<head>` in the Elements panel to confirm `<meta name="deploy-id">` is present and no unexpected inline `<script>` tags remain.
4. Simulate a stale chunk failure (for example, block a lazy-loaded JS chunk request in the Network panel and trigger the route or import that loads it).
5. Confirm the page reloads once, `sessionStorage.getItem("chunk-reload:once")` is `"1"`, and no CSP violation appears during or after recovery.
