# Prompt users when a new deploy is available

Use `chunk-reload/version` to check for a new deployment while the app is open. The callback can offer a refresh when the user is ready. Keep `chunk-reload/install` for recovery if a stale chunk fails to load first.

## Publish a version file

Give each deployment an ID, such as a CI release identifier, and publish it as `/version.json`. Use the same ID in the built page so a tab can tell which deployment it originally loaded.

For Vite, run this before building with `DEPLOY_ID` set by CI. Vite copies the file from `public/` to the build output:

```bash
node -e 'const fs = require("node:fs"); const deployId = process.env.DEPLOY_ID?.trim(); if (!deployId) throw new Error("Set DEPLOY_ID"); fs.mkdirSync("public", { recursive: true }); fs.writeFileSync("public/version.json", JSON.stringify({ deployId }));'
npm run build
```

For Webpack, run the same writer **after** building and replace both instances of `public` with the configured output directory (often `dist`). Publish the file with the matching HTML and assets. Pass the same deploy ID to your HTML template as the content of `<meta name="deploy-id">`, or supply it through one of the options below.

Serve `/version.json` with `Cache-Control: no-store`, or `Cache-Control: no-cache, max-age=0` to require revalidation. The client uses `fetch` with `cache: "no-store"`. Configure your CDN and service worker to let requests for this endpoint reach a fresh response, and exclude it from any SPA fallback that serves HTML.

## How the current version is resolved

The first non-empty value in this order becomes the baseline:

1. The `currentDeployId` option.
2. The content of `<meta name="deploy-id">`.
3. `window.__CHUNK_RELOAD_DEPLOY_ID`.
4. The first successful poll that yields a version. This response sets the baseline quietly.

The default parser checks the response for a non-empty JSON `deployId`, then a JSON `version`, and finally an `ETag` header. A baseline from a deploy ID is only compared with deploy IDs so an ETag-only response cannot trigger a false update. When the baseline is an ETag from the first poll, later ETags are compared with it. A different value triggers the callback once per distinct version.

## Offer a refresh

Add a banner to the page and start the check after the banner exists:

```html
<div id="deploy-banner" hidden role="status">
  New version available. <button type="button">Refresh</button>
</div>
```

```js
import "chunk-reload/install";
import { startVersionCheck } from "chunk-reload/version";

const banner = document.querySelector("#deploy-banner");
banner.querySelector("button").addEventListener("click", () => window.location.reload());

const stop = startVersionCheck({
  onUpdateAvailable({ current, latest }) {
    banner.dataset.current = current ?? "";
    banner.dataset.latest = latest;
    banner.hidden = false;
  },
});
```

Polling starts immediately when the tab is visible and repeats every 60 seconds by default. It pauses while the tab is hidden and checks again when it becomes visible. Call `stop()` when the app no longer needs the watcher, or pass an `AbortController`'s `signal` and stop it by calling `abort()` on that controller.

For a different response format, set `url` and provide an asynchronous `parseVersion(response)` callback. Return a version string or `null` to skip the response. The callback replaces the default JSON and ETag parsing, so handle response errors in the callback:

```js
const stop = startVersionCheck({
  url: "/deploy-id.txt",
  async parseVersion(response) {
    return response.ok ? (await response.text()).trim() || null : null;
  },
  onUpdateAvailable({ latest }) {
    console.info("New deployment available:", latest);
  },
});
```
