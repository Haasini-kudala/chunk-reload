export interface VersionUpdate {
  current: string | null;
  latest: string;
}

export interface VersionCheckOptions {
  /** Endpoint to poll for the active deploy version. Defaults to "/version.json". */
  url?: string;
  /** Polling interval in milliseconds. Defaults to 60000. */
  intervalMs?: number;
  /** Explicit baseline deploy ID. Falls back to meta tag, window global, or first poll. */
  currentDeployId?: string | null;
  /** Custom extractor for the deploy version from a fetch Response. */
  parseVersion?: (response: Response) => Promise<string | null>;
  /** Called once per distinct deploy ID when a newer non-empty deploy ID is detected. */
  onUpdateAvailable: (update: VersionUpdate) => void;
  /** Optional AbortSignal to stop polling and clean up listeners. */
  signal?: AbortSignal;
}

type VersionSource = "id" | "etag";

interface ParsedVersion {
  id: string;
  source: VersionSource;
}

function normalizeId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function readInitialDeployId(explicit?: string | null): string | null {
  const fromOption = normalizeId(explicit);
  if (fromOption !== null) return fromOption;
  if (
    typeof document === "object" &&
    document !== null &&
    typeof document.querySelector === "function"
  ) {
    const meta = document.querySelector('meta[name="deploy-id"]');
    if (meta && "content" in meta) {
      const fromMeta = normalizeId((meta as unknown as { content: unknown }).content);
      if (fromMeta !== null) return fromMeta;
    }
  }
  const fromWindow = normalizeId(
    (window as Window & { __CHUNK_RELOAD_DEPLOY_ID?: unknown }).__CHUNK_RELOAD_DEPLOY_ID,
  );
  if (fromWindow !== null) return fromWindow;
  return null;
}

async function defaultParseVersion(response: Response): Promise<ParsedVersion | null> {
  if (!response.ok) return null;
  try {
    const data: unknown = await response.json();
    if (typeof data === "object" && data !== null) {
      const record = data as { deployId?: unknown; version?: unknown };
      const fromDeployId = normalizeId(record.deployId);
      if (fromDeployId !== null) return { id: fromDeployId, source: "id" };
      const fromVersion = normalizeId(record.version);
      if (fromVersion !== null) return { id: fromVersion, source: "id" };
    }
  } catch {
    // Fall back to ETag when body is not JSON.
  }
  const etag = normalizeId(response.headers?.get?.("etag"));
  return etag !== null ? { id: etag, source: "etag" } : null;
}

export function startVersionCheck(options: VersionCheckOptions): () => void {
  if (typeof window === "undefined") return () => {};
  if (options.signal?.aborted) return () => {};

  const url = options.url ?? "/version.json";
  const intervalMs = options.intervalMs ?? 60_000;
  const customParse = options.parseVersion;

  let baseline = readInitialDeployId(options.currentDeployId);
  let baselineSource: VersionSource | null = baseline !== null ? "id" : null;
  const notified = new Set<string>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  let inFlight = false;

  const isHidden = (): boolean =>
    typeof document === "object" &&
    document !== null &&
    document.visibilityState === "hidden";

  const clearTimer = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const poll = async () => {
    if (stopped || inFlight || isHidden()) return;
    inFlight = true;
    try {
      const response = await fetch(url, {
        cache: "no-store",
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (stopped) return;

      let parsed: ParsedVersion | null;
      if (customParse) {
        const customId = normalizeId(await customParse(response));
        parsed = customId !== null ? { id: customId, source: "id" } : null;
      } else {
        parsed = await defaultParseVersion(response);
      }

      if (stopped || parsed === null) return;
      if (baseline === null) {
        baseline = parsed.id;
        baselineSource = parsed.source;
        return;
      }
      if (baselineSource !== null && parsed.source !== baselineSource) {
        return;
      }
      if (parsed.id !== baseline && !notified.has(parsed.id)) {
        notified.add(parsed.id);
        try {
          options.onUpdateAvailable({ current: baseline, latest: parsed.id });
        } catch {
          // Callback errors must not produce unhandled rejections.
        }
      }
    } catch {
      // Transient fetch or parse errors are ignored silently.
    } finally {
      inFlight = false;
    }
  };

  const schedule = () => {
    if (stopped || timer !== null || isHidden()) return;
    timer = setInterval(() => {
      void poll();
    }, intervalMs);
  };

  const onVisibilityChange = () => {
    if (stopped) return;
    if (isHidden()) {
      clearTimer();
    } else {
      void poll();
      schedule();
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimer();
    if (
      typeof document === "object" &&
      document !== null &&
      typeof document.removeEventListener === "function"
    ) {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    options.signal?.removeEventListener("abort", stop);
  };

  if (
    typeof document === "object" &&
    document !== null &&
    typeof document.addEventListener === "function"
  ) {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  options.signal?.addEventListener("abort", stop, { once: true });

  if (!isHidden()) {
    void poll();
    schedule();
  }

  return stop;
}
