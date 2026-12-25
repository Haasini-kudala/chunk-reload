# Use chunk-reload with Webpack 5 or Rspack

Use the plugin in your browser build to install the reload listener before
your app starts and stamp the generated HTML with a deploy ID. Both bundlers
use the same compiler hooks, with a Webpack factory from `chunk-reload/webpack`
and a named Rspack plugin from `chunk-reload/rspack`.

## Webpack 5

In `webpack.config.mjs`, add the plugin alongside `html-webpack-plugin` 5:

```js
import HtmlWebpackPlugin from "html-webpack-plugin"
import { chunkReloadWebpackPlugin } from "chunk-reload/webpack"

export default {
  mode: "production",
  entry: "./src/index.js",
  plugins: [new HtmlWebpackPlugin({ cache: false }), chunkReloadWebpackPlugin()],
}
```

Keep `cache: false` on the HTML plugin in watch mode. If asset names stay the
same across rebuilds, a cached page can keep the old deploy ID.

## Rspack

In `rspack.config.mjs`, use Rspack's built-in HTML plugin instead:

```js
import { HtmlRspackPlugin } from "@rspack/core"
import { ChunkReloadRspackPlugin } from "chunk-reload/rspack"

export default {
  mode: "production",
  entry: "./src/index.js",
  plugins: [new HtmlRspackPlugin(), new ChunkReloadRspackPlugin()],
}
```

The existing `chunkReloadWebpackPlugin()` import from `chunk-reload/webpack`
continues to work with Rspack. Both entry points share the same implementation
and options. The `@rspack/core` peer dependency remains optional.

After either build, open `dist/index.html`. Its head should contain a
`<meta name="deploy-id">` tag with the compilation hash as its content.

## Options and manual setup

| Option | Default | Effect |
| --- | --- | --- |
| `deployId` | Compilation hash | Pass a non-blank string, such as a release ID from CI, to override the hash. An empty or whitespace-only string uses the hash. |
| `install` | `true` | Prepend `chunk-reload/install` to each client entry. Set to `false` to leave entries alone while still generating the meta tag. |
| `enabled` | `true` | Set to `false` to disable both changes. Your own imports and HTML stay as written. |

When moving from manual setup, remove the old meta tag if the HTML plugin is
generating it. Remove your installer import or `installChunkReload()` call if
the plugin is adding the listener. To keep custom listener options, use
`chunkReloadWebpackPlugin({ install: false })` or
`new ChunkReloadRspackPlugin({ install: false })` and keep your manual call.

Without either supported HTML plugin, the installer is still prepended by
default, but no tag is generated. Supply the deploy ID in the HTML your
server or template renders. See the [manual setup](../README.md#where-it-runs).

## Multiple entries on one page

Separate runtimes each execute their own installer. If two or more entries
run on the same page, set `optimization: { runtimeChunk: "single" }` so
they share a module cache and install listeners only once.

If those entries need independent runtimes, set `install: false` and import
`"chunk-reload/install"` in one dedicated entry per page. Load that entry
before any application entries so the listener is in place when they start.
