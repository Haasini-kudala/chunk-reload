import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { handleNextChunkError, installNextRouterChunkReload } from "chunk-reload/next";

function routerEvents() {
  const handlers = new Set<(error: unknown) => void>();
  return {
    handlers,
    on(event: string, handler: (error: unknown) => void) {
      assert.equal(event, "routeChangeError");
      handlers.add(handler);
    },
    off(event: string, handler: (error: unknown) => void) {
      assert.equal(event, "routeChangeError");
      assert.ok(handlers.delete(handler));
    },
    emit(error: unknown) {
      for (const handler of handlers) handler(error);
    },
  };
}

function browser(t: TestContext, blocked?: "read" | "write") {
  const store = new Map<string, string>();
  const reload = t.mock.fn();
  const globals = {
    window: {},
    location: { reload },
    sessionStorage: {
      getItem(key: string) {
        if (blocked === "read") throw new Error("storage blocked");
        return store.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (blocked === "write") throw new Error("storage blocked");
        store.set(key, value);
      },
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return { store, reload };
}

const chunkError = new Error("Loading chunk 42 failed");

test("Next helpers neither reload nor subscribe during SSR", () => {
  const events = routerEvents();
  assert.equal(handleNextChunkError(chunkError), false);
  installNextRouterChunkReload(events)();
  assert.equal(events.handlers.size, 0);
});

test("App Router forwards a matched error and falls back on ordinary or repeated errors", (t) => {
  const { store, reload } = browser(t);
  const error = new Error("custom asset failure");
  const contexts: unknown[] = [];
  const options = {
    match: (value: unknown) => value === error,
    onBeforeReload: (ctx: unknown) => contexts.push(ctx),
  };
  assert.equal(handleNextChunkError(new Error("network unavailable"), options), false);
  assert.equal(handleNextChunkError(error, options), true);
  assert.equal(handleNextChunkError(chunkError, options), false);
  assert.equal(store.get("chunk-reload:once"), "1");
  assert.deepEqual(contexts, [{ error, previousDeployId: null, nextDeployId: null }]);
  assert.equal(reload.mock.callCount(), 1);
});

test("Pages Router ignores cancelled navigations, shares the guard, and detaches", (t) => {
  const { reload } = browser(t);
  const events = routerEvents();
  const custom = new Error("custom asset failure");
  const before = t.mock.fn();
  const stop = installNextRouterChunkReload(events, {
    match: (error) => error === custom, onBeforeReload: before,
  });
  events.emit(new Error("navigation failed"));
  events.emit(Object.assign(new Error("Loading chunk 9 failed"), { cancelled: true }));
  assert.equal(reload.mock.callCount(), 0);
  events.emit(custom);
  assert.equal(before.mock.calls[0].arguments[0].error, custom);
  assert.equal(handleNextChunkError(chunkError), false);
  assert.equal(reload.mock.callCount(), 1);
  stop();
  stop();
  assert.equal(events.handlers.size, 0);
});

for (const operation of ["read", "write"] as const) {
  test(`blocked storage ${operation} leaves both Next routers alone`, (t) => {
    const { reload } = browser(t, operation);
    const events = routerEvents();
    const before = t.mock.fn();
    const stop = installNextRouterChunkReload(events, { onBeforeReload: before });
    events.emit(chunkError);
    assert.equal(handleNextChunkError(chunkError, { onBeforeReload: before }), false);
    assert.equal(reload.mock.callCount(), 0);
    assert.equal(before.mock.callCount(), 0);
    stop();
  });
}
