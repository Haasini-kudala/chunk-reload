# Deploy IDs

The code lives in the frontend bundle only. It is not a backend. You can set an
optional static meta tag `name="deploy-id"`, or set
`window.__CHUNK_RELOAD_DEPLOY_ID`. When both are present and non-blank, the
`<meta name="deploy-id">` tag takes precedence. There is no database.

```html
<meta name="deploy-id" content="2026-12-16.1" />
```

```ts
// Fallback when no non-blank meta tag is set:
window.__CHUNK_RELOAD_DEPLOY_ID = "2026-12-16.2"
```

Bundler plugins can inject the meta tag or window value for you. See the
[Vite](vite-plugin.md), [Webpack](webpack-plugin.md), [Rspack](rspack-plugin.md),
and [esbuild](esbuild-plugin.md) guides.

## Read the last deploy transition

After a reload, read the recorded `{ previous, next }` deploy transition safely
with `readDeployTransition()`:

```ts
import { readDeployTransition } from "chunk-reload"

const transition = readDeployTransition()
if (transition) {
  console.log("Reloaded from", transition.previous, "to", transition.next)
}
```

It returns `null` safely in SSR, when `sessionStorage` is blocked or missing, or
when the stored entry is absent or invalid.

Before reloading, the listener writes a JSON object with shape
`{"previous": string | null, "next": string | null}` to `sessionStorage` under
`chunk-reload:deploy`:

```ts
const deploy = JSON.parse(sessionStorage.getItem("chunk-reload:deploy") ?? "null")
// e.g. { previous: "2026-12-16.1", next: "2026-12-16.2" }
```

For how deploy IDs interact with the one-reload guard, see [Behavior](behavior.md).
