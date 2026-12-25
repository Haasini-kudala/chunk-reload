import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { startVersionCheck, type VersionUpdate } from "../dist/version.js";

function installGlobals(
  t: { after: (fn: () => void) => void },
  overrides: Record<string, unknown>,
) {
  for (const [key, value] of Object.entries(overrides)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    if (value === undefined) {
      Reflect.deleteProperty(globalThis, key);
    } else {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

test("package.json exports ./version subpath", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(pkg.exports["./version"], {
    types: "./dist/version.d.ts",
    import: "./dist/version.js",
  });
});

test("startVersionCheck returns a no-op stop() in SSR when window is undefined", (t) => {
  installGlobals(t, { window: undefined });
  const stop = startVersionCheck({
    onUpdateAvailable: () => {
      assert.fail("should not fire in SSR");
    },
  });
  assert.doesNotThrow(() => stop());
});

test("detects updates from baseline, ignores ETag when baseline is a deploy ID, and deduplicates alternating versions", async (t) => {
  const responses: Array<() => Promise<Response>> = [
    async () => new Response(JSON.stringify({ deployId: "v1" }), { status: 200 }),
    async () => new Response(JSON.stringify({ version: "v2" }), { status: 200 }),
    async () => new Response(JSON.stringify({ version: "v2" }), { status: 200 }),
    async () => new Response("not-json", { status: 200, headers: { etag: '"v3"' } }),
    async () => new Response(JSON.stringify({ version: "v3" }), { status: 200 }),
    async () => new Response(JSON.stringify({ version: "v2" }), { status: 200 }),
    async () => new Response(JSON.stringify({ version: "v3" }), { status: 200 }),
  ];
  const fetchCalls: Array<{ url: string; cache?: RequestCache }> = [];
  let idx = 0;

  installGlobals(t, {
    window: { __CHUNK_RELOAD_DEPLOY_ID: "v1" },
    document: {
      visibilityState: "visible",
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    fetch: async (input: string | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), cache: init?.cache });
      const fn = responses[Math.min(idx++, responses.length - 1)];
      return fn();
    },
  });

  const updates: VersionUpdate[] = [];
  const stop = startVersionCheck({
    url: "/custom-version.json",
    intervalMs: 15,
    onUpdateAvailable: (u) => updates.push(u),
  });
  try {
    await new Promise((r) => setTimeout(r, 150));
  } finally {
    stop();
  }

  assert.ok(fetchCalls.length >= 7);
  assert.equal(fetchCalls[0].url, "/custom-version.json");
  assert.equal(fetchCalls[0].cache, "no-store");
  assert.deepEqual(updates, [
    { current: "v1", latest: "v2" },
    { current: "v1", latest: "v3" },
  ]);
});

test("supports ETag-to-ETag updates when baseline also comes from ETag", async (t) => {
  let step = 0;
  installGlobals(t, {
    window: {},
    document: {
      visibilityState: "visible",
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    fetch: async () => {
      step += 1;
      if (step === 1) {
        return new Response("<html>v1</html>", { status: 200, headers: { etag: '"etag-1"' } });
      }
      if (step === 2) {
        return new Response("<html>v2</html>", { status: 200, headers: { etag: '"etag-2"' } });
      }
      return new Response("<html>v2</html>", { status: 200, headers: { etag: '"etag-2"' } });
    },
  });

  const updates: VersionUpdate[] = [];
  const stop = startVersionCheck({
    url: "/",
    intervalMs: 15,
    onUpdateAvailable: (u) => updates.push(u),
  });
  try {
    await new Promise((r) => setTimeout(r, 75));
  } finally {
    stop();
  }

  assert.deepEqual(updates, [{ current: '"etag-1"', latest: '"etag-2"' }]);
});

test("currentDeployId takes precedence over meta tag and window global", async (t) => {
  installGlobals(t, {
    window: { __CHUNK_RELOAD_DEPLOY_ID: "window-id" },
    document: {
      visibilityState: "visible",
      querySelector: () => ({ content: "meta-id" }),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    fetch: async () => new Response(JSON.stringify({ deployId: "next-id" }), { status: 200 }),
  });

  const updates: VersionUpdate[] = [];
  const stop = startVersionCheck({
    currentDeployId: "explicit-id",
    intervalMs: 100,
    onUpdateAvailable: (u) => updates.push(u),
  });
  try {
    await flush();
  } finally {
    stop();
  }

  assert.deepEqual(updates, [{ current: "explicit-id", latest: "next-id" }]);
});

test("supports custom parseVersion and ignores non-OK HTTP responses in default parser", async (t) => {
  let step = 0;
  installGlobals(t, {
    window: {},
    document: {
      visibilityState: "visible",
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    fetch: async () => {
      step += 1;
      if (step === 1) return new Response("error", { status: 500, headers: { etag: '"err"' } });
      if (step === 2) return new Response("missing", { status: 404 });
      return new Response(JSON.stringify({ deployId: "v2" }), { status: 200 });
    },
  });

  const defaultUpdates: VersionUpdate[] = [];
  const stopDefault = startVersionCheck({
    currentDeployId: "v1",
    intervalMs: 15,
    onUpdateAvailable: (u) => defaultUpdates.push(u),
  });
  try {
    await new Promise((r) => setTimeout(r, 75));
  } finally {
    stopDefault();
  }
  assert.deepEqual(defaultUpdates, [{ current: "v1", latest: "v2" }]);

  installGlobals(t, {
    window: {},
    document: {
      visibilityState: "visible",
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    fetch: async () => new Response("release-99", { status: 200 }),
  });

  const customUpdates: VersionUpdate[] = [];
  const stopCustom = startVersionCheck({
    currentDeployId: "release-98",
    intervalMs: 100,
    parseVersion: async (res) => (res.ok ? res.text() : null),
    onUpdateAvailable: (u) => customUpdates.push(u),
  });
  try {
    await flush();
  } finally {
    stopCustom();
  }
  assert.deepEqual(customUpdates, [{ current: "release-98", latest: "release-99" }]);
});

test("uses first successful poll as baseline when no deploy ID is set and ignores fetch errors", async (t) => {
  let step = 0;
  installGlobals(t, {
    window: {},
    document: {
      visibilityState: "visible",
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    fetch: async () => {
      step += 1;
      if (step === 1) throw new TypeError("offline");
      if (step === 2) return new Response(JSON.stringify({ deployId: "first" }), { status: 200 });
      return new Response(JSON.stringify({ deployId: "second" }), { status: 200 });
    },
  });

  const updates: VersionUpdate[] = [];
  const stop = startVersionCheck({
    intervalMs: 25,
    onUpdateAvailable: (u) => updates.push(u),
  });
  try {
    await new Promise((r) => setTimeout(r, 95));
  } finally {
    stop();
  }

  assert.deepEqual(updates, [{ current: "first", latest: "second" }]);
});

test("pauses when transitioning visible -> hidden, resumes on hidden -> visible, and cleans up on stop()", async (t) => {
  const visListeners: Array<() => void> = [];
  let hidden = false;
  let fetches = 0;

  installGlobals(t, {
    window: {},
    document: {
      get visibilityState() {
        return hidden ? "hidden" : "visible";
      },
      querySelector: () => ({ content: "meta-v1" }),
      addEventListener: (type: string, fn: () => void) => {
        if (type === "visibilitychange") visListeners.push(fn);
      },
      removeEventListener: (type: string, fn: () => void) => {
        if (type === "visibilitychange") {
          const i = visListeners.indexOf(fn);
          if (i !== -1) visListeners.splice(i, 1);
        }
      },
    },
    fetch: async () => {
      fetches += 1;
      return new Response(JSON.stringify({ deployId: "meta-v1" }), { status: 200 });
    },
  });

  const stop = startVersionCheck({
    intervalMs: 20,
    onUpdateAvailable: () => {},
  });

  await flush();
  assert.equal(fetches, 1, "polls immediately while visible");

  hidden = true;
  for (const fn of [...visListeners]) fn();
  const countWhenHidden = fetches;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fetches, countWhenHidden, "pauses polling after visible -> hidden");

  hidden = false;
  for (const fn of [...visListeners]) fn();
  await flush();
  assert.ok(fetches > countWhenHidden, "resumes polling after hidden -> visible");

  stop();
  const countAfterStop = fetches;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fetches, countAfterStop, "must not poll after stop()");
  assert.equal(visListeners.length, 0, "stop() must remove visibilitychange listener");
});

test("stops on AbortSignal and ignores already-aborted signal", async (t) => {
  const visListeners: Array<() => void> = [];
  let fetches = 0;

  installGlobals(t, {
    window: {},
    document: {
      visibilityState: "visible",
      querySelector: () => null,
      addEventListener: (type: string, fn: () => void) => {
        if (type === "visibilitychange") visListeners.push(fn);
      },
      removeEventListener: (type: string, fn: () => void) => {
        if (type === "visibilitychange") {
          const i = visListeners.indexOf(fn);
          if (i !== -1) visListeners.splice(i, 1);
        }
      },
    },
    fetch: async () => {
      fetches += 1;
      return new Response(JSON.stringify({ deployId: "v2" }), { status: 200 });
    },
  });

  const preAborted = new AbortController();
  preAborted.abort();
  startVersionCheck({
    intervalMs: 20,
    signal: preAborted.signal,
    onUpdateAvailable: () => {
      assert.fail("should not fire when signal is already aborted");
    },
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(fetches, 0, "must not poll for already-aborted signal");
  assert.equal(visListeners.length, 0, "must not attach listeners for already-aborted signal");

  const controller = new AbortController();
  startVersionCheck({
    intervalMs: 20,
    signal: controller.signal,
    onUpdateAvailable: () => {},
  });
  await flush();
  assert.ok(fetches >= 1);

  controller.abort();
  const countAfterAbort = fetches;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fetches, countAfterAbort, "must not poll after abort");
  assert.equal(visListeners.length, 0, "must clean up visibilitychange listener on abort");
});
