# Use chunk-reload with Rspack

In an existing Rspack app, run `npm install chunk-reload`. Use the named
plugin from `chunk-reload/rspack` in the **browser** build. Rspack's built-in
`HtmlRspackPlugin` generates the page; you don't need a separate HTML package.

```js
// rspack.config.mjs
import { HtmlRspackPlugin } from "@rspack/core"
import { ChunkReloadRspackPlugin } from "chunk-reload/rspack"

const development = process.env.NODE_ENV === "development"

export default {
  mode: development ? "development" : "production",
  entry: "./src/index.js",
  output: { chunkFilename: "[name].[contenthash].js" },
  plugins: [
    new HtmlRspackPlugin(),
    new ChunkReloadRspackPlugin({
      deployId: process.env.RELEASE_ID,
      install: true,
      enabled: !development,
    }),
  ],
}
```

The plugin adds `<meta name="deploy-id" content="...">` to the generated
HTML head. Give each release a non-blank ID, or leave `RELEASE_ID` unset to
use the compilation hash. By default the plugin also prepends
`chunk-reload/install` to each entry so it starts listening before your app
runs. Remove any old manual installer or deploy-ID tag. If another system
generates the HTML, the automatic installer still works, but you must supply
the tag yourself if you want an ID.

For a TypeScript config, import the options as a **type**, not a runtime
value. For example, to keep the tag but install your own listener:

```ts
import {
  ChunkReloadRspackPlugin,
  type ChunkReloadRspackPluginOptions,
} from "chunk-reload/rspack"

const options: ChunkReloadRspackPluginOptions = { install: false }
// Use new ChunkReloadRspackPlugin(options) in the plugins array above.
```

With `install: false`, call the installer once at the start of your browser
entry. The hook runs synchronously just before a recovery reload:

```js
// src/index.js
import { installChunkReload } from "chunk-reload"

installChunkReload({
  onBeforeReload: ({ nextDeployId }) => console.info("Reloading build", nextDeployId),
})
```

With `enabled: false` the plugin makes **neither** change. It does not remove
a manual installer from your source. If you install manually, skip that call
in development too if you don't want recovery there.

## Verify a deploy swap locally

1. Build release A (`RELEASE_ID=A` in the config above). Serve the output
   over HTTP and open a fresh tab. Inspect the generated meta tag; it should
   say `A`. Leave a lazy route or button that runs `import()` untouched.
2. Change that lazy module's contents and build release B with `RELEASE_ID=B`.
   Replace the served files on the **same origin** so the old hashed chunk
   returns a real 404 and a reload serves B's HTML. Don't refresh the A tab.
3. In the A tab, trigger the lazy import and let the rejection reach the
   window. Expect one reload. Check the new page's meta tag for `B` and
   `sessionStorage.getItem("chunk-reload:once")` for `"1"`. The ID passed
   to the hook was `A`: it came from the failing page, not the new response.
4. Before triggering the lazy import on B, make its chunk return 404 too.
   Trigger it. Because B is a new deploy ID for this tab, one fresh reload is
   allowed. After that, a persistent failure on the same deploy ID stays visible
   without another reload. Alternating back to A's ID also stays blocked. If
   session storage can't be read or written, even the first automatic reload is
   skipped to avoid a loop.

For shared runtime and multi-entry setups, see the [Webpack plugin
guide](webpack-plugin.md). See [CDN caching](cdn-caching.md) for real
deployments and the [error reference](error-reference.md) for the failures
the listener recognizes.
