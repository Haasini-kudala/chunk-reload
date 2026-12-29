# Recover from stale chunks in Next.js

When a deployment removes a JavaScript chunk that an open tab still needs, Next.js can report the error through its router. Use `chunk-reload/next` to give the tab one automatic reload and a normal fallback if recovery cannot proceed. Install the dependency with `npm install chunk-reload`.

## App Router

In `app/error.tsx`, forward the error from a client effect. Keep the framework's `reset` callback available so the user can retry rendering the segment if the page stays open.

```tsx
"use client";

import { useEffect } from "react";
import { handleNextChunkError } from "chunk-reload/next";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    handleNextChunkError(error);
  }, [error]);

  return (
    <section>
      <p>This page could not load.</p>
      <button onClick={reset}>Try again</button>
    </section>
  );
}
```

Use a separate `app/global-error.tsx` to catch failures in the root layout. The fallback replaces the root layout, so it must render its own `html` and `body`.

```tsx
"use client";

import { useEffect } from "react";
import { handleNextChunkError } from "chunk-reload/next";

export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    handleNextChunkError(error);
  }, [error]);

  return (
    <html>
      <body>
        <p>The application could not load.</p>
        <button onClick={reset}>Try again</button>
      </body>
    </html>
  );
}
```

## Pages Router

Subscribe to `routeChangeError` in `pages/_app.tsx`. Return the adapter's cleanup function from the effect so the subscription is removed on unmount. The adapter ignores cancelled navigations.

```tsx
import { useEffect } from "react";
import type { AppProps } from "next/app";
import { useRouter } from "next/router";
import { installNextRouterChunkReload } from "chunk-reload/next";

export default function App({ Component, pageProps }: AppProps) {
  const { events } = useRouter();
  useEffect(() => installNextRouterChunkReload(events), [events]);
  return <Component {...pageProps} />;
}
```

Both adapters are safe to import during SSR. The effects run in the browser, where the adapters have access to the tab's reload guard.

## Identify the deployment

Give every build a stable identifier. On Vercel, use `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` when it is available at build time. On other hosts, pass a CI release identifier as a public build variable. If you set Next.js's `generateBuildId`, use that same release identifier for both.

Set `<meta name="deploy-id" content="…">` through your root layout metadata or Pages Router head. For example, add this to the App Router root layout and merge the `other` entry into any existing metadata:

```tsx
import type { Metadata } from "next";

const deployId = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA;

export const metadata: Metadata = {
  other: deployId ? { "deploy-id": deployId } : {},
};
```

You can also set `window.__CHUNK_RELOAD_DEPLOY_ID` in your client bootstrap before any router error is handled. A nonempty deploy meta tag takes precedence over the window value.

## What gets matched

The built-in detector recognizes `ChunkLoadError`, messages containing `Loading chunk` and `Failed to load chunk`, and several browser messages about failed dynamic imports. A bare `Failed to load script` or MIME-type error may lack one of those markers. If your router produces a distinct message for stale chunks, use the adapter's optional `match` callback to recognize that message. Keep the rule specific to chunk failures.

When the browser reports an HTML MIME type for a missing `/_next/static/chunks/*.js` file, inspect that request in the Network panel. Configure your CDN or server to return a missing-asset response for those URLs instead of serving the HTML route fallback.

## Verify recovery in a test deployment

1. Open a tab on build A and leave a lazy route unopened.
2. Serve build B. In the test environment, make the old route chunk unavailable without changing the HTML already loaded in the tab.
3. Open the lazy route in the old tab and verify one automatic reload. Leave a chunk broken in the resulting page to confirm the adapter stops retrying in that tab and the App Router fallback or Pages Router error behavior stays available.

If the tab cannot write to session storage, the adapter skips automatic recovery. Verify with a fresh tab when repeating the experiment.

## Peer dependency notes

Both helpers share the global installer's one-reload guard and accept its
`match` and `onBeforeReload` options. The adapter does not import Next.js or
React at runtime. The examples were tested with Next.js 13.4 and 16.5. Next.js
is an optional peer; older Next.js projects can continue using the core package
without this adapter.
