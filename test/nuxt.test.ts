import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { installNuxtChunkReload } from "chunk-reload/nuxt";
import { installChunkReload, readDeployTransition } from "../dist/index.js";

function setGlobal(t: TestContext, name: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}

function browser(t: TestContext) {
  const data = new Map<string, string>();
  const listeners = new Map<string, (event: unknown) => void>();
  let reloads = 0;
  setGlobal(t, "window", {
    __CHUNK_RELOAD_DEPLOY_ID: "new",
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  });
  setGlobal(t, "sessionStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  setGlobal(t, "location", { reload: () => { reloads++; } });
  return { data, listeners, get reloads() { return reloads; } };
}

type Handler = (payload: { error: unknown }) => void;

function nuxt() {
  const handlers = new Set<Handler>();
  let unhooks = 0;
  return {
    app: {
      hook(name: "app:chunkError", handler: Handler) {
        assert.equal(name, "app:chunkError");
        handlers.add(handler);
        return () => {
          unhooks++;
          handlers.delete(handler);
        };
      },
    },
    handlers,
    fail(error: unknown) {
      for (const handler of handlers) handler({ error });
    },
    get unhooks() { return unhooks; },
  };
}

const chunkError = new TypeError("Failed to fetch dynamically imported module: /_nuxt/about.js");

test("the nuxt subpath is exported without dependencies", () => {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(packageJson.exports["./nuxt"], {
    types: "./dist/nuxt.d.ts",
    import: "./dist/nuxt.js",
  });
  assert.deepEqual(packageJson.typesVersions["*"].nuxt, ["dist/nuxt.d.ts"]);
  assert.equal(packageJson.dependencies, undefined);
});

test("SSR neither hooks nor throws", t => {
  setGlobal(t, "window", undefined);
  const { app, handlers } = nuxt();
  installNuxtChunkReload(app)();
  assert.equal(handlers.size, 0);
});

test("app:chunkError reloads once and records the deploy transition", t => {
  const page = browser(t);
  const { app, fail } = nuxt();
  page.data.set("chunk-reload:deploy", JSON.stringify({ previous: null, next: "old" }));
  const before: unknown[] = [];
  installNuxtChunkReload(app, {
    onBeforeReload: context => before.push([context, page.reloads]),
  });
  fail(new Error("ordinary application error"));
  assert.equal(page.reloads, 0);
  fail(new Error("route failed", { cause: chunkError }));
  fail(chunkError);
  assert.equal(page.reloads, 1);
  assert.deepEqual(readDeployTransition(), { previous: "old", next: "new" });
  assert.equal(before.length, 1);
  assert.equal((before[0] as [unknown, number])[1], 0);
});

test("the hook and the global installer share one reload", t => {
  const page = browser(t);
  const { app, fail } = nuxt();
  const stopGlobal = installChunkReload();
  installNuxtChunkReload(app);
  // Nuxt emits app:chunkError from the same event the global installer listens to.
  page.listeners.get("vite:preloadError")?.({ payload: chunkError });
  fail(chunkError);
  stopGlobal();
  assert.equal(page.reloads, 1);
});

test("custom match reloads", t => {
  const page = browser(t);
  const { app, fail } = nuxt();
  const custom = new Error("bundle missing");
  installNuxtChunkReload(app, { match: error => error === custom });
  fail(new Error("other"));
  assert.equal(page.reloads, 0);
  fail(custom);
  assert.equal(page.reloads, 1);
});

test("cleanup unhooks once and ignores late errors", t => {
  const page = browser(t);
  const state = nuxt();
  const stop = installNuxtChunkReload(state.app);
  const [late] = state.handlers;
  stop();
  stop();
  assert.equal(state.unhooks, 1);
  late({ error: chunkError });
  assert.equal(page.reloads, 0);
});

for (const [description, storage] of [
  ["missing", undefined],
  ["unreadable", { getItem() { throw new Error("blocked"); } }],
  ["unwritable", { getItem: () => null, setItem() { throw new Error("blocked"); } }],
] as const) {
  test(`does not reload with ${description} sessionStorage`, t => {
    setGlobal(t, "window", {});
    setGlobal(t, "sessionStorage", storage);
    setGlobal(t, "location", { reload: () => assert.fail("unexpected reload") });
    const { app, fail } = nuxt();
    installNuxtChunkReload(app);
    fail(chunkError);
  });
}
