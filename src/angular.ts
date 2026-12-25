import { reloadOnce } from "./install.js";
import type { ChunkReloadOptions } from "./install.js";

export interface AngularChunkErrorHandlerOptions extends ChunkReloadOptions {
  /** Receives the original Angular error whenever recovery does not reload the tab. */
  onError?: (error: unknown) => void;
}

/** An Angular ErrorHandler provider value, without a runtime dependency on Angular. */
export function createAngularChunkErrorHandler({
  onError = error => console.error(error),
  ...options
}: AngularChunkErrorHandlerOptions = {}): { handleError(error: unknown): void } {
  return {
    handleError(error) {
      if (typeof window !== "undefined") {
        // Zone.js wraps an unhandled promise's original reason in `rejection`.
        // The shared detector already follows the reason's nested `cause` chain.
        const reason = typeof error === "object" && error !== null && "rejection" in error
          ? error.rejection ?? error
          : error;
        if (reloadOnce(reason, options)) return;
      }
      onError(error);
    },
  };
}
