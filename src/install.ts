import { isChunkLoadFailure } from "./detect.js";

const ONCE_KEY = "chunk-reload:once";
const DEPLOY_KEY = "chunk-reload:deploy";

export interface BeforeReloadContext {
  error: unknown;
  previousDeployId: string | null;
  nextDeployId: string | null;
}

export interface ChunkReloadOptions {
  /** Check errors missed by the built-in detector. Thrown errors count as non-matches. */
  match?: (error: unknown) => boolean;
  /** Optional synchronous callback run right before location.reload(). Thrown errors are ignored. */
  onBeforeReload?: (context: BeforeReloadContext) => void;
}

declare global {
  interface Window {
    __CHUNK_RELOAD_DEPLOY_ID?: string;
  }
}

let installed = false;
let activeUninstall: () => void = () => {};

export function installChunkReload(options?: ChunkReloadOptions): () => void {
  if (typeof window === "undefined") return () => {};
  if (installed) return activeUninstall;
  installed = true;

  const onError = (event: ErrorEvent) => {
    reloadOnce(event.error ?? event.message, options);
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    reloadOnce(event.reason, options);
  };
  const onPreloadError = (event: Event) => {
    if (reloadOnce(event, options) && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("vite:preloadError", onPreloadError);

  let removed = false;
  const uninstall = () => {
    if (removed) return;
    removed = true;
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("vite:preloadError", onPreloadError);
    installed = false;
    activeUninstall = () => {};
  };
  activeUninstall = uninstall;
  return uninstall;
}

function readDeployId(): string | null {
  if (
    typeof document === "object" &&
    document !== null &&
    typeof document.querySelector === "function"
  ) {
    const meta = document.querySelector('meta[name="deploy-id"]');
    if (typeof HTMLMetaElement !== "undefined" && meta instanceof HTMLMetaElement) {
      const content = meta.content.trim();
      if (content !== "") return content;
    }
  }
  const fromWindow = window.__CHUNK_RELOAD_DEPLOY_ID;
  if (typeof fromWindow === "string" && fromWindow.trim() !== "") return fromWindow.trim();
  return null;
}

function previousDeployId(): string | null {
  const raw = sessionStorage.getItem(DEPLOY_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && "next" in parsed) {
      const next = (parsed as { next: unknown }).next;
      return typeof next === "string" ? next : null;
    }
  } catch {
    return null;
  }
  return null;
}

/** @internal Not part of the public API. Used by chunk-reload/react. */
export interface ReloadOnceOverrides {
  /** Deploy ID to record as `next` instead of reading the meta tag or window global. */
  deployId?: string;
  /** sessionStorage key for the one-reload guard. Defaults to `chunk-reload:once`. */
  storageKey?: string;
}

/**
 * @internal Not part of the public API. Used by chunk-reload/sw.
 * True when the one-reload guard is unset, or when the current deploy ID
 * differs from the ID recorded at the last reload (a fresh deploy).
 */
export function isReloadGuardOpen(overrides?: ReloadOnceOverrides): boolean {
  try {
    const onceKey = overrides?.storageKey || ONCE_KEY;
    if (!sessionStorage.getItem(onceKey)) return true;
    const previous = previousDeployId();
    const next = overrides?.deployId?.trim() || readDeployId();
    return next != null && next !== previous;
  } catch {
    return false;
  }
}

/** @internal Not part of the public API. Used by chunk-reload/react. */
export function reloadOnce(
  error: unknown,
  options?: ChunkReloadOptions,
  overrides?: ReloadOnceOverrides,
): boolean {
  if (!isChunkLoadFailure(error)) {
    try {
      if (options?.match?.(error) !== true) return false;
    } catch {
      return false;
    }
  }
  let previous: string | null;
  let next: string | null;
  try {
    const onceKey = overrides?.storageKey || ONCE_KEY;
    previous = previousDeployId();
    next = overrides?.deployId?.trim() || readDeployId();
    // Block when the once flag is set and the deploy ID is unchanged or absent.
    // A new non-empty deploy ID unlocks one fresh reload for this tab.
    if (sessionStorage.getItem(onceKey) && (next == null || next === previous)) {
      return false;
    }
    sessionStorage.setItem(DEPLOY_KEY, JSON.stringify({ previous, next }));
    sessionStorage.setItem(onceKey, "1");
  } catch {
    return false;
  }
  try {
    options?.onBeforeReload?.({ error, previousDeployId: previous, nextDeployId: next });
  } catch {
    // A failing callback must not prevent the reload.
  }
  location.reload();
  return true;
}

export default installChunkReload;
