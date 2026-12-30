# Behavior

v0 listens for a failed chunk and reloads one time. It does not add telemetry;
the Vite plugin is opt-in.

One reload covers a tab that is one deploy behind. A later deploy with a new
deploy ID allows one fresh reload; the same ID never reloads twice in that tab,
and a missing deploy ID keeps the classic one-reload-per-tab rule.

## What the listener does

- sessionStorage key: `chunk-reload:once` (set to `1` before the reload)
- Listens for `error`, `unhandledrejection`, and `vite:preloadError`
- Reloads for these chunk-load failures:
  - **webpack:** error name `ChunkLoadError` or a message containing `Loading chunk`.
  - **webpack CSS chunks:** a message containing `Loading CSS chunk` (mini-css-extract-plugin)
    or `Loading css chunk` (built-in CSS loading).
  - **Turbopack / Next.js:** a message containing `Failed to load chunk`.
  - **Vite and other native dynamic imports:** a browser message containing
    `Failed to fetch dynamically imported module`, `error loading dynamically imported module`,
    or `Importing a module script failed`.
  - **Vite CSS preload errors:** a message containing `Unable to preload CSS for`.
- Before reload, stores previous and next deploy ids as JSON in sessionStorage under `chunk-reload:deploy`
- If `chunk-reload:once` is already set, it does not reload again unless the
  current deploy ID is non-empty and not already recorded in `chunk-reload:seen`
  (one reload per new deploy ID; never twice for the same ID)
- `chunk-reload:seen` stores a short JSON array of deploy IDs already reloaded
  for in this tab (capped at 10)
- If `window` is missing (SSR), `installChunkReload` returns a no-op function without attaching listeners
- `installChunkReload()` returns an uninstall function that removes the three listeners so it can be cleanly detached or reinstalled
- The matched message substrings are re-exported from the package root as read-only `CHUNK_LOAD_MESSAGES`
- `isChunkLoadFailure` unwraps nested `error`, `reason`, and `payload` properties (one level) and walks `cause` chains safely against cycles
- On `vite:preloadError`, `event.preventDefault()` is called only when a reload is triggered

For install options such as `match` and `onBeforeReload`, see
[Install and options](install.md). For deploy ID setup, see
[Deploy IDs](deploy-id.md). For private browsing, Safari bfcache, and local
recovery checks, see [Troubleshooting](troubleshooting.md).
