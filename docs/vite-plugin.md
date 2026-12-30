# Use chunk-reload with Vite

For a Vite 5 or newer app with an HTML entry, let the production build add the deploy
ID and bundle the reload listener. Install the package in your app:

```sh
npm install chunk-reload
```

Add the plugin to your existing `vite.config.ts`:

```ts
import { defineConfig } from "vite"
import { chunkReloadPlugin } from "chunk-reload/vite"

export default defineConfig({
  plugins: [chunkReloadPlugin()],
})
```

Build the app and inspect `dist/index.html`, not the dev server. By default,
the built HTML has a `<meta name="deploy-id">` tag in its head, and Vite
bundles the installer as part of the client code.

## Choose a deploy ID

With no options, the plugin fingerprints the emitted chunks and assets. It
processes them in filename order and includes both names and contents, so
identical output produces the same ID. HTML files are excluded so that the
order of pages in a multi-page build does not change the ID.

If two releases differ only in HTML, the fingerprint can stay the same. To
distinguish those releases, supply a non-blank commit SHA or release ID, for
example `chunkReloadPlugin({ deployId: "release-2026-12-22.1" })`. Set this
value from your release process rather than leaving it fixed across deploys.
An omitted or blank `deployId` uses the automatic fingerprint. On Vite 5, an
explicit `deployId` should not contain quotes or other HTML special characters,
because Vite 5 does not escape them.

## Migrate from manual setup

| Desired behavior | Plugin call | What to keep in the app |
| --- | --- | --- |
| Plugin supplies the ID and listener | `chunkReloadPlugin()` | Remove the manual deploy-ID meta tag and client installer import. |
| Plugin supplies only the ID | `chunkReloadPlugin({ install: false })` | Remove the manual meta tag; keep `import "chunk-reload/install"` or your custom installer in the client entry. |
| Plugin supplies neither | `chunkReloadPlugin({ enabled: false })` | Keep any manual setup you still want; disabling the plugin does not remove your own code. |

## Builds without client HTML

The plugin does nothing in the dev server or SSR build. A library build with
no HTML entry has no page to inject into. For SSR apps that render their own
HTML, supply the deploy-ID meta tag in the rendered document and import
`"chunk-reload/install"` from the browser entry, not the server entry. See
the [manual deploy ID example](deploy-id.md).

The Vite integration adds no runtime dependency to the core package.
