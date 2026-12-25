# Error monitoring: logging recovered chunk errors

A chunk error that triggers a reload is easy to lose. The old page is gone before most loggers can send anything, and the new page loads normally, so nothing looks wrong afterwards. This guide shows how to keep a small record across the reload and hand it to your own logger once the page is back.

chunk-reload itself sends nothing over the network. It has no endpoint, no telemetry, and no logger integration. Every example below sends data only through code your app already owns, and only if you add it.

> Availability: `onBeforeReload` and `isChunkLoadFailure()` are available in the published package. `readDeployTransition()` is available in version 0.2.0 and later; it is not in version 0.1.1.

## Save a record in `onBeforeReload`, log it after the reload

`installChunkReload` accepts an `onBeforeReload` callback. It runs just before the page reloads, with one argument: `{ error, previousDeployId, nextDeployId }`. The `error` value is the original error, typed as `unknown`. Both deploy IDs are `string | null`. There is no `deployId` option on `installChunkReload`: deploy IDs are read from `<meta name="deploy-id" content="...">` or `window.__CHUNK_RELOAD_DEPLOY_ID` (which `chunk-reload/vite` can also inject), so either ID is `null` when no deploy ID was known, and `previousDeployId` is also `null` on the first reload in a tab session.

The callback is synchronous. The page does not wait for async work started inside it, so a `fetch`, a logger call that sends over the network, or an `await` may never finish before the reload. Keep the callback to a small synchronous write, and do the logging after the reload instead. Errors thrown inside the callback are ignored and do not stop the reload, but storage access can still throw in your own code, so wrap it in `try`/`catch` as shown.

```ts
import { installChunkReload } from 'chunk-reload';

const RECOVERED_KEY = 'app:recovered-chunk-error';

installChunkReload({
  onBeforeReload({ error, previousDeployId, nextDeployId }) {
    const record = {
      message: error instanceof Error ? error.message : String(error),
      previousDeployId,
      nextDeployId,
    };
    try {
      sessionStorage.setItem(RECOVERED_KEY, JSON.stringify(record));
    } catch {
      // Storage can be blocked or full. The reload still happens.
    }
  },
});
```

After the page loads, read the record, clear it, and only then log it. Clearing first means a later page load in the same tab does not log the same recovery again, even if the logger throws.

```ts
type RecoveredChunkError = {
  message: string;
  previousDeployId: string | null;
  nextDeployId: string | null;
};

function takeRecoveredChunkError(): RecoveredChunkError | null {
  try {
    const raw = sessionStorage.getItem(RECOVERED_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(RECOVERED_KEY);
    return JSON.parse(raw) as RecoveredChunkError;
  } catch {
    // Blocked storage or a malformed record: nothing to log.
    return null;
  }
}
```

Run this once during app startup, after your logger is ready.

### Generic logger example

Replace `logger` with whatever your app already uses:

```ts
const recovered = takeRecoveredChunkError();
if (recovered) {
  logger.info('chunk_reload_recovered', recovered);
}
```

### Sentry example

The same record can go to Sentry as a message with the deploy IDs attached. This uses your existing Sentry setup; chunk-reload does not depend on Sentry.

```ts
import * as Sentry from '@sentry/browser';

const recovered = takeRecoveredChunkError();
if (recovered) {
  Sentry.captureMessage('Recovered chunk load failure', {
    level: 'info',
    tags: { chunk_reload: 'recovered' },
    extra: {
      message: recovered.message,
      previousDeployId: recovered.previousDeployId,
      nextDeployId: recovered.nextDeployId,
    },
  });
}
```

Logging recovered errors at `info` level, or under a dedicated tag, keeps them visible as a count of how often deploys break open tabs without paging anyone for a page that fixed itself.

## Reading the deploy transition with `readDeployTransition()`

On every reload triggered by a chunk-load failure, chunk-reload records the deploy transition in `sessionStorage`, not only after a deploy ID change: with no deploy ID configured it records `{ previous: null, next: null }`, and on the first reload in a tab session it records `{ previous: null, next: "<id>" }`. In version 0.2.0 and later (not in 0.1.1, see the availability note above), `readDeployTransition()` reads that record back:

```ts
import { readDeployTransition } from 'chunk-reload';

const transition = readDeployTransition();
// transition is { previous: string | null, next: string | null } or null.
if (transition) {
  logger.info('deploy_transition', transition);
}
```

It returns `null` when there is no recorded transition, when the stored value is not valid, or when `sessionStorage` is blocked, so always handle the `null` case. Note the field names differ from `onBeforeReload`: here they are `previous` and `next`.

Reading does not clear the entry. It stays in `sessionStorage` for the rest of the tab session, so calling `readDeployTransition()` on every page load and logging the result each time would report the same transition again and again. Guard the log call with your own marker, for example:

```ts
const LOGGED_KEY = 'app:deploy-transition-logged';

function logDeployTransitionOnce(): void {
  const transition = readDeployTransition();
  if (!transition) return;
  try {
    const marker = `${transition.previous ?? ''}->${transition.next ?? ''}`;
    if (sessionStorage.getItem(LOGGED_KEY) === marker) return;
    sessionStorage.setItem(LOGGED_KEY, marker);
  } catch {
    // Storage is blocked. Log anyway, or return here to avoid repeats.
  }
  logger.info('deploy_transition', transition);
}
```

## Tag chunk errors instead of dropping them

Your global error handler or logger will also see chunk errors that chunk-reload did not recover from, for example a second failure after the one allowed reload, or a failure while storage was blocked. `isChunkLoadFailure()` identifies them:

```ts
import { isChunkLoadFailure } from 'chunk-reload';

window.addEventListener('error', (event) => {
  logger.error('window_error', {
    message: event.message,
    chunkLoadFailure: isChunkLoadFailure(event.error ?? event.message),
  });
});
```

In Sentry, the same check can tag events in `beforeSend`:

```ts
Sentry.init({
  // your existing options
  beforeSend(event, hint) {
    if (isChunkLoadFailure(hint.originalException)) {
      event.tags = { ...event.tags, chunk_load_failure: 'true' };
    }
    return event;
  },
});
```

Tagging lets you filter recovered noise out of your main error view while still counting it. Dropping every chunk error instead (for example returning `null` from `beforeSend` whenever `isChunkLoadFailure()` matches) would also hide the failures that did not recover: the user is left on a broken page, and you would have no record that it happened. Keep the events, tag them, and alert on the unrecovered ones.

## Checklist

- Keep `onBeforeReload` synchronous and small: save the message and both deploy IDs, nothing more.
- Read and clear your record once after the page loads, then log it with your own logger.
- Handle `null` from `readDeployTransition()`, and remember it does not clear its `sessionStorage` entry.
- Wrap storage access in `try`/`catch`; blocked storage must not break startup or the reload.
- Tag chunk errors with `isChunkLoadFailure()` rather than dropping them.
