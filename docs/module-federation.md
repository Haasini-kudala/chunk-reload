# Recover from stale Module Federation chunks

A Module Federation host can keep using an older remote after that remote deploys independently. The host may still have a container loaded whose runtime requests an old hashed chunk, or the remote entry URL may have changed. If the needed file is gone, the browser can report `ChunkLoadError: Loading chunk ... failed` or `Loading script failed`. Reloading the host can help when it fetches a fresh entry and all the new remote assets are available.

## Install in the host's browser build

Run `npm install chunk-reload` in the host app. Register the listener once in the host shell that owns the page. Remotes running in the same page share that listener and its reload guard.

For Webpack 5, add `chunkReloadWebpackPlugin()` alongside your existing federation configuration and `html-webpack-plugin` 5:

```js
// webpack.config.mjs
import webpack from "webpack"
import HtmlWebpackPlugin from "html-webpack-plugin"
import { chunkReloadWebpackPlugin } from "chunk-reload/webpack"

export default {
  mode: "production",
  entry: "./src/bootstrap.js",
  plugins: [
    new webpack.container.ModuleFederationPlugin({
      name: "host",
      remotes: { catalog: "catalog@https://catalog.example.com/remoteEntry.js" },
    }),
    new HtmlWebpackPlugin({ cache: false }),
    chunkReloadWebpackPlugin(),
  ],
}
```

For Rspack's built-in Module Federation 1.5 plugin, keep `@module-federation/runtime-tools` installed as described in the [Rspack plugin documentation](https://rspack.rs/plugins/webpack/module-federation-plugin). Use the named chunk-reload plugin with `HtmlRspackPlugin`:

```js
// rspack.config.mjs
import { HtmlRspackPlugin, rspack } from "@rspack/core"
import { ChunkReloadRspackPlugin } from "chunk-reload/rspack"

export default {
  mode: "production",
  entry: "./src/bootstrap.js",
  output: { uniqueName: "host" },
  plugins: [
    new rspack.container.ModuleFederationPlugin({
      name: "host",
      remotes: { catalog: "catalog@https://catalog.example.com/remoteEntry.js" },
    }),
    new HtmlRspackPlugin(),
    new ChunkReloadRspackPlugin(),
  ],
}
```

Both integrations add the listener to the client entry and put the host's deploy ID in the generated HTML. That ID identifies the page that failed. Publish and cache remote entries separately from the host's build.

## Match a wrapped remote load error

The host listens for browser `error` and `unhandledrejection` events. The default matcher recognizes `ChunkLoadError` and messages such as `Loading chunk`, including recognizable errors preserved in an error's `cause`. `Loading script failed` alone needs a custom matcher. If a framework handles a rejection before it reaches the window, its own error handler controls the fallback.

Use a custom `match` for a failure your host loader can identify as a missing remote asset. For example, if your loader emits `Catalog remote entry returned HTTP 404` only when that entry returns a 404, add this to the host's browser bootstrap:

```js
// src/bootstrap.js
import { installChunkReload } from "chunk-reload"

installChunkReload({
  match: (error) =>
    error instanceof Error && error.message === "Catalog remote entry returned HTTP 404",
})
```

When using this manual call, pass `{ install: false }` to `chunkReloadWebpackPlugin()` or `new ChunkReloadRspackPlugin()` to keep the deploy ID tag and let the bootstrap supply the listener options. The custom matcher runs only when built-in detection misses the error. Keep your application's normal error handling for remote initialization, shared dependency, and other failures.

Before reloading, the listener writes the `chunk-reload:once` guard to `sessionStorage`. The host's deploy ID controls whether another reload is allowed. A remote-only deploy keeps the same host ID, so a second failure on that host ID cannot trigger another automatic reload. A later host deploy with a new ID can recover once more. See [Behavior](behavior.md) for the guard details. If a remote is down or the entry still points to missing assets, show your normal error or retry UI. Reload is skipped if session storage is unavailable.

## Cache entries and chunks separately

| Asset | Recommended `Cache-Control` | Reason |
| --- | --- | --- |
| Host HTML and stable remote entry URLs such as `remoteEntry.js` | `no-cache` | Revalidate these URLs so a reload can discover the currently deployed assets. |
| Federated chunks with content hashes in their filenames | `public, max-age=31536000, immutable` | A changed chunk gets a new URL. |

Publish the new chunks before publishing their entry. Keep previous chunks available during rollout so existing tabs can finish loading them. Exclude remote entries and chunk URLs from SPA HTML fallbacks so a missing file returns a 404.

See the [Webpack plugin guide](webpack-plugin.md), [Rspack plugin guide](rspack-plugin.md), [CDN caching guide](cdn-caching.md), and [chunk-load error reference](error-reference.md) for related setup and troubleshooting.
