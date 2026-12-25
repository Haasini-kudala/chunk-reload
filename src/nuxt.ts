import { reloadOnce } from "./install.js";
import type { ChunkReloadOptions } from "./install.js";

interface NuxtApp {
  hook(name: "app:chunkError", handler: (payload: { error: unknown }) => void): () => void;
}

/**
 * Recover chunk failures reported by Nuxt's `app:chunkError` hook.
 * Returns an idempotent cleanup that removes the hook.
 */
export function installNuxtChunkReload(
  nuxtApp: NuxtApp,
  options?: ChunkReloadOptions,
): () => void {
  if (typeof window === "undefined") return () => {};

  let removed = false;
  const unhook = nuxtApp.hook("app:chunkError", ({ error }) => {
    if (!removed) reloadOnce(error, options);
  });
  return () => {
    if (removed) return;
    removed = true;
    unhook();
  };
}
