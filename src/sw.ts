import { isChunkLoadFailure } from "./detect.js";
import { reloadOnce } from "./install.js";
import type { ChunkReloadOptions } from "./install.js";

export interface UpdateServiceWorkersOptions {
  /** Whether to call registration.update() before messaging waiting workers. Defaults to true. */
  updateRegistrations?: boolean;
  /** Message posted to registration.waiting. Pass null to skip posting. Defaults to { type: "SKIP_WAITING" }. */
  skipWaitingMessage?: unknown;
  /** Maximum milliseconds to wait for service worker updates before continuing. Defaults to 2000. */
  timeoutMs?: number;
}

export interface ServiceWorkerChunkReloadOptions
  extends ChunkReloadOptions,
    UpdateServiceWorkersOptions {}

const ONCE_KEY = "chunk-reload:once";
const DEFAULT_SKIP_WAITING = { type: "SKIP_WAITING" };

function matchesChunkError(error: unknown, options?: ChunkReloadOptions): boolean {
  if (isChunkLoadFailure(error)) return true;
  try {
    return options?.match?.(error) === true;
  } catch {
    return false;
  }
}

function canReload(): boolean {
  try {
    return !sessionStorage.getItem(ONCE_KEY);
  } catch {
    return false;
  }
}

/** Check active Service Worker registrations for updates and ask any waiting worker to activate. */
export async function updateServiceWorkers(
  options?: UpdateServiceWorkersOptions,
): Promise<void> {
  if (
    typeof navigator === "undefined" ||
    !navigator.serviceWorker ||
    typeof navigator.serviceWorker.getRegistrations !== "function"
  ) {
    return;
  }

  const shouldUpdate = options?.updateRegistrations ?? true;
  const message =
    options?.skipWaitingMessage !== undefined
      ? options.skipWaitingMessage
      : DEFAULT_SKIP_WAITING;
  const timeoutMs = options?.timeoutMs ?? 2000;

  const work = (async () => {
    let registrations: readonly ServiceWorkerRegistration[];
    try {
      registrations = await navigator.serviceWorker.getRegistrations();
    } catch {
      return;
    }

    await Promise.all(
      registrations.map(async (reg) => {
        if (shouldUpdate && typeof reg?.update === "function") {
          try {
            await reg.update();
          } catch {
            // Ignore failed update checks so guarded reload still proceeds.
          }
        }
        if (message !== null && reg?.waiting && typeof reg.waiting.postMessage === "function") {
          try {
            reg.waiting.postMessage(message);
          } catch {
            // Ignore postMessage failures.
          }
        }
      }),
    );
  })();

  if (timeoutMs > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        work,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  } else {
    await work;
  }
}

/**
 * Listen for chunk-load failures, nudge active Service Workers to update/skipWaiting,
 * and then perform the single sessionStorage-guarded reload.
 */
export function installServiceWorkerChunkReload(
  options?: ServiceWorkerChunkReloadOptions,
): () => void {
  if (typeof window === "undefined") return () => {};

  let removed = false;
  let recovering = false;

  const handle = (error: unknown): boolean => {
    if (removed || recovering) return false;
    if (!matchesChunkError(error, options)) return false;
    if (!canReload()) return false;

    recovering = true;
    void updateServiceWorkers(options).finally(() => {
      recovering = false;
      if (!removed) {
        reloadOnce(error, options);
      }
    });
    return true;
  };

  const onError = (event: ErrorEvent) => {
    handle(event.error ?? event.message);
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    handle(event.reason);
  };
  const onPreloadError = (event: Event) => {
    if (handle(event) && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("vite:preloadError", onPreloadError);

  return () => {
    if (removed) return;
    removed = true;
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("vite:preloadError", onPreloadError);
  };
}
