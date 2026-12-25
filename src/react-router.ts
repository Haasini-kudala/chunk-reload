import { isChunkLoadFailure } from "./detect.js";
import { reloadOnce } from "./install.js";
import type { ChunkReloadOptions } from "./install.js";

const WRAPPER_KEYS = ["error", "reason", "payload", "cause"] as const;

function unwrapRouteChunkError(error: unknown): unknown {
  if (!isChunkLoadFailure(error)) return error;
  const seen = new Set<object>();
  let current = error;
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    let inner: unknown;
    for (const key of WRAPPER_KEYS) {
      if (!(key in current)) continue;
      const value = (current as Record<string, unknown>)[key];
      if (value != null && isChunkLoadFailure(value)) {
        inner = value;
        break;
      }
    }
    if (inner === undefined) break;
    current = inner;
  }
  return current;
}

/**
 * Recover a chunk-load failure caught by a React Router `errorElement`.
 * Returns true when a reload was triggered. Non-chunk route errors and SSR
 * return false so the normal error UI can render.
 */
export function handleRouteChunkError(
  error: unknown,
  options?: ChunkReloadOptions,
): boolean {
  if (typeof window === "undefined") return false;
  return reloadOnce(unwrapRouteChunkError(error), options);
}
