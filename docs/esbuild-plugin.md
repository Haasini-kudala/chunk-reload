# Use chunk-reload with esbuild

Add the plugin to your browser build script. Install a version of
`chunk-reload` that exports `chunk-reload/esbuild` alongside esbuild.

```js
// build.mjs
import * as esbuild from "esbuild"
import { chunkReloadEsbuildPlugin } from "chunk-reload/esbuild"

await esbuild.build({
  entryPoints: ["src/main.js"],
  outdir: "dist",
  platform: "browser",
  bundle: true,
  format: "esm",
  splitting: true,
  plugins: [chunkReloadEsbuildPlugin()],
})
```

Run `node build.mjs` and load `dist/main.js` as a module from your page.
The plugin prepends a setup module that imports the installer by default
(`install: true`) and sets `window.__CHUNK_RELOAD_DEPLOY_ID` before your
entry runs when an ID is available. It doesn't edit the HTML. Remove an
old installer import if the plugin is installing it for you. A non-blank
`<meta name="deploy-id">` takes precedence over the window value; remove
it only if you want to use the injected ID instead.

The plugin only runs with `bundle: true` and the browser platform (also
the default if you omit `platform`). It leaves Node and neutral builds
alone. For SSR, add it to the client build, not the server build. The plugin
supports esbuild 0.17 and newer, which stays an optional peer dependency.

## Choose a deploy ID

By default the plugin runs a second build in memory with the same options
and other plugins, but without itself. It skips output files ending in
`.map`, sorts the rest by project-relative path, and hashes each path,
byte length and contents with SHA-256. The first 16 hex characters are the
ID for all entries in this build. Identical paths and bytes give the same
ID; changing just an emitted stylesheet can change it too.

To skip the extra build, use `chunkReloadEsbuildPlugin({ deployId: "release-42" })`
and change the ID for each release. This is useful when other plugins
should run only once, or when a release changes HTML outside the build.
An omitted, empty or whitespace-only ID uses the fingerprint. If the
fingerprint build fails but the application build succeeds, the plugin
still installs the listener by default, but doesn't set the window ID.
Keep a server-rendered deploy-ID meta tag in that case, or supply a
non-blank `deployId`.

The ID is not a cache-busting URL. esbuild still uses your filename
patterns: hashed chunk names can change, but the entry above is always
`main.js`. Don't serve that fixed URL with an immutable cache policy.

## Configure the listener yourself

For custom callbacks, use `chunkReloadEsbuildPlugin({ install: false })` in
the build script. This still injects the ID when available but leaves
installation to your browser entry. Call the installer there before
starting the app:

```js
// src/main.js
import { installChunkReload } from "chunk-reload"

installChunkReload({
  match: error => error instanceof Error && error.name === "RouteModuleUnavailable",
  onBeforeReload: ({ nextDeployId }) => console.info("Reloading build", nextDeployId),
})
```

Use an error name your app reserves for a missing route module. The built-in
chunk detector still runs; `match` handles errors it doesn't recognize.
The plugin is enabled by default (`enabled: true`). To disable both
injection and automatic installation, use
`chunkReloadEsbuildPlugin({ enabled: false })`. This leaves your own imports
and installer calls untouched.

## Verify the built app

1. Serve the built page over HTTP and open it in a fresh tab. Inspect
   `window.__CHUNK_RELOAD_DEPLOY_ID` in the console. With the default
   options it should be a 16-character hex string; with the release ID
   above it should be `"release-42"`. If the default fingerprint is absent,
   supply an explicit ID or retain your server-provided meta tag.
2. In a local test build, make a lazy chunk return 404 without removing the
   entry script. Trigger the dynamic import and let the rejection reach the
   window. The tab should reload once.
3. In the same tab, inspect `sessionStorage.getItem("chunk-reload:once")`
   (it should be `"1"`). Trigger the missing import again while the deploy ID
   is unchanged. The failure is still visible, but there should be no second
   reload. A later page with a new deploy ID is allowed one fresh reload; the
   same ID never reloads twice in that tab.
