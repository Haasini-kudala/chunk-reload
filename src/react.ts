import { Component, useCallback, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { installChunkReload, reloadOnce } from "./install.js";
import type { ChunkReloadOptions } from "./install.js";

const noop = () => {};

/**
 * Installs the global chunk-reload listeners on mount and removes them on
 * unmount. Returns a stable function that uninstalls them early. Does nothing
 * during server rendering because effects do not run there.
 */
export function useChunkReload(options?: ChunkReloadOptions): () => void {
  const latest = useRef(options);
  latest.current = options;
  const uninstallRef = useRef<() => void>(noop);

  useEffect(() => {
    // Read the latest options on each event so re-renders never go stale.
    const uninstall = installChunkReload({
      match: (error) => latest.current?.match?.(error) === true,
      onBeforeReload: (context) => latest.current?.onBeforeReload?.(context),
    });
    uninstallRef.current = uninstall;
    return () => {
      uninstall();
      uninstallRef.current = noop;
    };
  }, []);

  return useCallback(() => uninstallRef.current(), []);
}

export interface ChunkReloadBoundaryProps {
  children?: ReactNode;
  /**
   * Shown when the error is unrelated to chunk loading, or when a reload
   * already ran. If omitted, the error is rethrown to the next boundary.
   */
  fallback?: ReactNode | ((error: unknown) => ReactNode);
  /** Check errors missed by the built-in detector. Thrown errors count as non-matches. */
  match?: (error: unknown) => boolean;
  /** Deploy ID to record as the next deploy instead of the meta tag or window global. */
  deployId?: string;
  /** sessionStorage key for the one-reload guard. Defaults to `chunk-reload:once`. */
  storageKey?: string;
}

interface ChunkReloadBoundaryState {
  hasError: boolean;
  error: unknown;
  status: "idle" | "pending" | "reloading" | "shown";
}

/**
 * Error boundary for React.lazy() chunk failures. A matching error triggers the
 * same one-reload guard as the global listener; anything else renders `fallback`.
 */
export class ChunkReloadBoundary extends Component<
  ChunkReloadBoundaryProps,
  ChunkReloadBoundaryState
> {
  state: ChunkReloadBoundaryState = { hasError: false, error: undefined, status: "idle" };

  static getDerivedStateFromError(error: unknown): ChunkReloadBoundaryState {
    return { hasError: true, error, status: "pending" };
  }

  componentDidCatch(error: unknown): void {
    const { match, deployId, storageKey } = this.props;
    let reloading = false;
    if (typeof window !== "undefined") {
      try {
        reloading = reloadOnce(error, { match }, { deployId, storageKey });
      } catch {
        reloading = false;
      }
    }
    this.setState({ status: reloading ? "reloading" : "shown" });
  }

  render(): ReactNode {
    const { hasError, error, status } = this.state;
    if (!hasError) return this.props.children ?? null;
    if (status !== "shown") return null;
    const { fallback } = this.props;
    if (fallback === undefined) throw error;
    return typeof fallback === "function" ? fallback(error) : fallback;
  }
}
