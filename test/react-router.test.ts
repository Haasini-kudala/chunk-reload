import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { handleRouteChunkError } from "../dist/react-router.js";
import { installChunkReload } from "../dist/index.js";

function mockBrowser(t: TestContext) {
  const store = new Map<string, string>();
  const listeners = new Map<string, (event: unknown) => void>();
  let reloads = 0;
  let blocked = false;
  const sessionStorage = {
    getItem: (key: string) => {
      if (blocked) throw new Error("storage blocked");
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => store.set(key, value),
  };
  const globals = {
    window: {
      __CHUNK_RELOAD_DEPLOY_ID: "new",
      addEventListener(type: string, listener: (event: unknown) => void) {
        listeners.set(type, listener);
      },
      removeEventListener(type: string) {
        listeners.delete(type);
      },
    },
    document: undefined,
    sessionStorage,
    location: {
      reload() {
        assert.equal(store.get("chunk-reload:once"), "1");
        reloads++;
      },
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return {
    store,
    listeners,
    sessionStorage,
    get reloads() {
      return reloads;
    },
    setBlocked(value: boolean) {
      blocked = value;
    },
  };
}

test("the react-router subpath is exported without core runtime dependencies", () => {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

  assert.deepEqual(packageJson.exports["./react-router"], {
    types: "./dist/react-router.d.ts",
    import: "./dist/react-router.js",
  });
  assert.deepEqual(packageJson.sideEffects, [packageJson.exports["./install"].import]);
  assert.equal(packageJson.dependencies, undefined);
});

test("handleRouteChunkError is a no-op in SSR", (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
  Reflect.deleteProperty(globalThis, "window");

  const failure = new TypeError("Failed to fetch dynamically imported module");
  assert.equal(handleRouteChunkError(failure), false);
  assert.equal(handleRouteChunkError(null), false);
  assert.equal(handleRouteChunkError(undefined), false);
});

test("handleRouteChunkError shares detection, guard and hook behavior", (t) => {
  let stopGlobal = () => {};
  t.after(() => stopGlobal());
  const browser = mockBrowser(t);
  const { store, listeners, sessionStorage } = browser;
  stopGlobal = installChunkReload();
  assert.equal(typeof listeners.get("error"), "function");

  const failure = new TypeError("Failed to fetch dynamically imported module");
  const notFound = { status: 404, statusText: "Not Found" };
  const serverError = { status: 500, statusText: "Internal Server Error", data: "boom" };
  let beforeReload: unknown;
  const options = {
    onBeforeReload(context: unknown) {
      beforeReload = context;
      assert.equal(store.get("chunk-reload:once"), "1");
      assert.equal(browser.reloads, 0);
    },
  };

  assert.equal(handleRouteChunkError(notFound, options), false);
  assert.equal(handleRouteChunkError(serverError, options), false);
  assert.equal(handleRouteChunkError(null, options), false);
  assert.equal(handleRouteChunkError(undefined, options), false);
  const throwingMatch = new Error("route module failed");
  assert.equal(
    handleRouteChunkError(throwingMatch, {
      match: () => {
        throw new Error("bad match");
      },
    }),
    false,
  );
  assert.equal(browser.reloads, 0);
  assert.equal(store.size, 0);

  browser.setBlocked(true);
  assert.equal(handleRouteChunkError(failure, options), false);
  browser.setBlocked(false);
  assert.equal(browser.reloads, 0);
  assert.equal(store.size, 0);

  Reflect.deleteProperty(globalThis, "sessionStorage");
  assert.equal(handleRouteChunkError(failure, options), false);
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    writable: true,
    value: sessionStorage,
  });

  store.set("chunk-reload:deploy", JSON.stringify({ previous: null, next: "old" }));
  const wrapped = { error: new Error("route loader failed", { cause: failure }) };
  assert.equal(handleRouteChunkError(wrapped, options), true);
  assert.deepEqual(beforeReload, { error: failure, previousDeployId: "old", nextDeployId: "new" });
  assert.equal(store.get("chunk-reload:deploy"), JSON.stringify({ previous: "old", next: "new" }));
  assert.equal(browser.reloads, 1);

  // A route error consumes the global listener's allowance.
  assert.equal(handleRouteChunkError(failure, options), false);
  listeners.get("error")?.({ error: failure });
  assert.equal(browser.reloads, 1);

  // A global listener reload consumes handleRouteChunkError's allowance.
  store.clear();
  listeners.get("error")?.({ error: failure });
  assert.equal(browser.reloads, 2);
  assert.equal(handleRouteChunkError(failure, options), false);
  assert.equal(browser.reloads, 2);

  store.clear();
  const custom = new Error("route module failed");
  assert.equal(handleRouteChunkError(custom, { match: (error) => error === custom }), true);
  assert.equal(browser.reloads, 3);
  assert.equal(handleRouteChunkError(custom, { match: (error) => error === custom }), false);
  assert.equal(browser.reloads, 3);
});

test("handleRouteChunkError terminates on cyclic wrappers", (t) => {
  const browser = mockBrowser(t);

  const selfCause = new TypeError("Failed to fetch dynamically imported module") as TypeError & {
    cause?: unknown;
  };
  selfCause.cause = selfCause;
  assert.equal(handleRouteChunkError(selfCause), true);
  assert.equal(browser.reloads, 1);
  assert.equal(handleRouteChunkError(selfCause), false);
  assert.equal(browser.reloads, 1);

  const wrapper: { error?: unknown } = {};
  wrapper.error = wrapper;
  browser.store.clear();
  assert.equal(handleRouteChunkError(wrapper), false);
  assert.equal(browser.reloads, 1);

  browser.store.clear();
  const chunkError = new TypeError("Loading chunk 7 failed") as TypeError & { cause?: unknown };
  const mixed: { error?: unknown } = { error: chunkError };
  chunkError.cause = mixed;
  assert.equal(handleRouteChunkError(mixed), true);
  assert.equal(browser.reloads, 2);
  assert.equal(handleRouteChunkError(mixed), false);
  assert.equal(browser.reloads, 2);
});
