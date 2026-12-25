import { reloadOnce } from "./install.js";
import type { ChunkReloadOptions } from "./install.js";

function routerAlreadyReloaded(error: unknown): boolean {
  // TanStack Router's own lazyRouteComponent reloads once per missing module and
  // leaves this marker. The error only reaches onCatch if that reload did not help.
  const message = typeof error === "object" && error !== null && "message" in error
    ? error.message
    : undefined;
  try {
    return sessionStorage.getItem(`tanstack_router_reload:${message}`) !== null;
  } catch {
    return true;
  }
}

/**
 * Recover a chunk-load failure caught by a TanStack Router error boundary.
 * Returns true when a reload was triggered. SSR, unrelated errors, blocked storage
 * and repeated failures return false so the normal error component can render.
 */
export function handleTanStackRouterChunkError(
  error: unknown,
  options?: ChunkReloadOptions,
): boolean {
  if (typeof window === "undefined" || routerAlreadyReloaded(error)) return false;
  return reloadOnce(error, options);
}
