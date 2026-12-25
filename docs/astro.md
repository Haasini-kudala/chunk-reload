# Recover stale chunks in Astro

A tab can have yesterday's HTML but not yet have downloaded an island. For
example, `client:visible` waits until the island enters the viewport;
`client:idle` waits for idle time. If the next deployment removes the old
hashed module in `/_astro/`, the delayed import can get a 404. A
`<ClientRouter />` navigation can keep the same browser document alive:
changing pages is not itself evidence of a chunk failure.

## Install in the shared layout

Run `npm install chunk-reload`. Astro renders its own pages: although it uses
Vite to bundle scripts, its rendered HTML is not a Vite HTML entry. Putting
`chunkReloadPlugin()` in `vite.plugins` alone did **not** inject a deploy ID
or listener in an Astro 7.5.3 static build. Put both in a layout shared by
the pages you want to protect:

```astro
---
import { ClientRouter } from "astro:transitions";
const deployId = import.meta.env.PUBLIC_DEPLOY_ID;
---
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="deploy-id" content={deployId} />
    <script>
      import { installChunkReload, isChunkLoadFailure } from "chunk-reload";
      installChunkReload({
        onBeforeReload({ nextDeployId }) {
          console.info("Recovering a stale chunk on build", nextDeployId);
        },
      });
      document.addEventListener("astro:hydration-error", (event) => {
        if (event instanceof CustomEvent && isChunkLoadFailure(event.detail?.error)) {
          window.reportError(event.detail.error);
        }
      });
    </script>
    <ClientRouter />
  </head>
  <body><slot /></body>
</html>
```

Supply a public release ID (for example a commit SHA) **at build time**.
Keep the import inside the plain, Astro-processed browser `<script>`, not
in server frontmatter or an `is:inline` script. Keep `<ClientRouter />`
only if your app already uses it. The bundled script runs once per document;
there is no need to reinstall on `astro:page-load`.

The installer sees matching global errors, unhandled rejections and
`vite:preloadError`. In Astro 7.5.3 the island runtime catches a failed
hydration import, retries it, and emits a bubbling `astro:hydration-error`
if it still fails. The handler above forwards **only a recognized chunk
failure** to the global listener. It doesn't cancel Astro's error reporting
or reload on ordinary component exceptions. In Astro versions without this
event, an island error caught and logged internally may never reach the
installer. Don't rely on it to fix every navigation error or initial script
404; keeping old assets available is the more reliable fix.

If you also build **separate Vite HTML entries** and want the Vite plugin to
stamp those without installing a second listener, configure it like this.
This is optional and does not replace either part of the Astro layout:

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import { chunkReloadPlugin } from "chunk-reload/vite";

export default defineConfig({
  vite: { plugins: [chunkReloadPlugin({ install: false })] },
});
```

The deploy ID records which build was on the page when recovery ran. The
guard is **once per tab session**, not once per deploy: changing the ID or
navigating with `ClientRouter` does not clear `chunk-reload:once`. If storage
is unavailable, no reload is attempted.

## Try a deploy swap locally

1. Build release A with `PUBLIC_DEPLOY_ID=release-a npx astro build` and run
   `npx astro preview`. Open a fresh tab, then follow an internal link to a
   page with a below-the-fold `client:visible` island. Don't scroll yet.
2. Change the island's client code so its hashed filename changes. Stop the
   preview, build with `PUBLIC_DEPLOY_ID=release-b npx astro build`, and
   restart preview on the **same origin and port**, without refreshing the
   tab. Verify A's island URL is absent from B's build.
3. Scroll the island into view. In the Network panel with **Preserve log**,
   look for the old module's 404 (Astro may retry it), one full document
   reload and a working B island. The page's deploy meta now says
   `release-b`; `sessionStorage.getItem("chunk-reload:once")` is `"1"`.
4. To check the loop guard, repeat in a fresh tab and block the island module
   from **both** builds in DevTools. Even when B's hydration also fails, there
   should be no second full reload. Unblock the requests after the test.

See [Vite HTML injection](vite-plugin.md) and [keeping old chunks available](cdn-caching.md).
