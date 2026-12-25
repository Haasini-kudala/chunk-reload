import { reloadOnce, type ChunkReloadOptions } from "./install.js";

interface ClientError {
  error: unknown;
  kind?: string;
}

interface SvelteKitOptions<Input extends ClientError, Result> extends ChunkReloadOptions {
  /** Share this sessionStorage guard between the client hook and Vite preloads. */
  storageKey?: string;
  handleError?: (input: Input) => Result;
}

/** SvelteKit client hooks. Creating the hooks does not register any listeners. */
export function createSvelteKitHooks<Input extends ClientError = ClientError, Result = void>(
  options: SvelteKitOptions<Input, Result> = {},
) {
  function onPreloadError(event: Event) {
    if (reloadOnce(event, options, { storageKey: options.storageKey })) event.preventDefault();
  }
  /** Attempt recovery for a client error without choosing the app's return value. */
  function reloadOnError(input: ClientError): boolean {
    // SvelteKit 3 also forwards expected HTTP errors. Leave those to the app.
    return (input.kind === undefined || input.kind === "unknown") &&
      typeof window !== "undefined" &&
      reloadOnce(input.error, options, { storageKey: options.storageKey });
  }
  return {
    reloadOnError,
    init(): void {
      if (typeof window !== "undefined") window.addEventListener("vite:preloadError", onPreloadError);
    },
    handleError(input: Input): Result | undefined {
      if (reloadOnError(input)) return;
      if (options.handleError) return options.handleError(input);
      if (input.kind === undefined || input.kind === "unknown") console.error(input.error);
    },
  };
}
