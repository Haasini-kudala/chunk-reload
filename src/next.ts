import { reloadOnce } from "./install.js";
import type { ChunkReloadOptions } from "./install.js";

/** Forward an App Router error from a client-side boundary effect. */
export function handleNextChunkError(error: unknown, options?: ChunkReloadOptions): boolean {
  return typeof window !== "undefined" && reloadOnce(error, options);
}

interface RouterEvents {
  on(event: "routeChangeError", handler: (error: unknown) => void): void;
  off(event: "routeChangeError", handler: (error: unknown) => void): void;
}

/** Subscribe to Pages Router errors; return the cleanup for the _app effect. */
export function installNextRouterChunkReload(events: RouterEvents, options?: ChunkReloadOptions): () => void {
  if (typeof window === "undefined") return () => {};

  const onError = (error: unknown) => {
    if (typeof error === "object" && error !== null && "cancelled" in error && error.cancelled === true) return;
    handleNextChunkError(error, options);
  };
  events.on("routeChangeError", onError);
  let attached = true;
  return () => {
    if (!attached) return;
    attached = false;
    events.off("routeChangeError", onError);
  };
}
