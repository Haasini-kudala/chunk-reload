import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { StrictMode, createElement } from "react";
import type { ReactNode } from "react";
import renderer from "react-test-renderer";
import { ChunkReloadBoundary, useChunkReload } from "chunk-reload/react";

const { create, act } = renderer;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function chunkError(): Error {
  const error = new Error("Loading chunk 9 failed.");
  error.name = "ChunkLoadError";
  return error;
}

function Boom({ error }: { error: Error }): never {
  throw error;
}

function setup(t: TestContext, { withWindow = true, storageThrows = false } = {}) {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const store = new Map<string, string>();
  let reloads = 0;
  const globals: Record<string, unknown> = {};
  if (withWindow) {
    globals.window = {
      addEventListener(type: string, listener: (event: unknown) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type: string, listener: (event: unknown) => void) {
        listeners.get(type)?.delete(listener);
      },
    };
    globals.sessionStorage = {
      getItem(key: string) {
        if (storageThrows) throw new Error("blocked");
        return store.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (storageThrows) throw new Error("blocked");
        store.set(key, String(value));
      },
    };
    globals.location = { reload: () => { reloads += 1; } };
  }
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  // React logs caught render errors to console.error; keep test output readable.
  t.mock.method(console, "error", () => {});
  const count = () => ["error", "unhandledrejection", "vite:preloadError"].map((type) => listeners.get(type)?.size ?? 0);
  const fire = (type: string, event: unknown) => {
    for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
  };
  return { store, count, fire, reloads: () => reloads };
}

function render(element: ReactNode) {
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = create(element as never); });
  return tree;
}

test("useChunkReload installs on mount and cleans up on unmount", (t) => {
  const env = setup(t);
  function Probe() {
    useChunkReload();
    return null;
  }
  const tree = render(createElement(Probe));
  assert.deepEqual(env.count(), [1, 1, 1]);
  act(() => tree.unmount());
  assert.deepEqual(env.count(), [0, 0, 0]);
});

test("useChunkReload returns a stable function that uninstalls early", (t) => {
  const env = setup(t);
  const seen: Array<() => void> = [];
  function Probe() {
    seen.push(useChunkReload());
    return null;
  }
  const tree = render(createElement(Probe));
  act(() => tree.update(createElement(Probe)));
  assert.equal(seen[0], seen[seen.length - 1]);
  seen[0]();
  assert.deepEqual(env.count(), [0, 0, 0]);
  act(() => tree.unmount());
  assert.deepEqual(env.count(), [0, 0, 0]);
});

test("useChunkReload survives StrictMode double mounting and uses the latest options", (t) => {
  const env = setup(t);
  const calls: string[] = [];
  function Probe({ label }: { label: string }) {
    useChunkReload({ onBeforeReload: () => calls.push(label) });
    return null;
  }
  const strict = (label: string) => createElement(Probe as never, { label }) as never;
  const tree = render(createElement(StrictMode, null, strict("first")));
  assert.deepEqual(env.count(), [1, 1, 1]);
  act(() => tree.update(createElement(StrictMode, null, strict("second")) as never));
  env.fire("error", { error: chunkError() });
  assert.deepEqual(calls, ["second"]);
  assert.equal(env.reloads(), 1);
  act(() => tree.unmount());
  assert.deepEqual(env.count(), [0, 0, 0]);
});

test("ChunkReloadBoundary renders children when nothing throws", (t) => {
  setup(t);
  const tree = render(createElement(ChunkReloadBoundary, { fallback: "fallback" }, "child"));
  assert.equal(tree.toJSON(), "child");
});

test("ChunkReloadBoundary reloads once on a chunk error and renders nothing meanwhile", (t) => {
  const env = setup(t);
  const tree = render(
    createElement(ChunkReloadBoundary, { fallback: "fallback" }, createElement(Boom, { error: chunkError() })),
  );
  assert.equal(env.reloads(), 1);
  assert.equal(env.store.get("chunk-reload:once"), "1");
  assert.equal(tree.toJSON(), null);
});

test("ChunkReloadBoundary shows the fallback instead of looping when a reload already ran", (t) => {
  const env = setup(t);
  // No deploy ID is configured, so the once flag alone must block another reload.
  env.store.set("chunk-reload:once", "1");
  const received: unknown[] = [];
  const error = chunkError();
  const tree = render(
    createElement(
      ChunkReloadBoundary,
      { fallback: (caught: unknown) => { received.push(caught); return "function fallback"; } },
      createElement(Boom, { error }),
    ),
  );
  assert.equal(env.reloads(), 0);
  assert.equal(tree.toJSON(), "function fallback");
  assert.equal(received[0], error);
});

test("ChunkReloadBoundary leaves unrelated errors alone and renders the fallback", (t) => {
  const env = setup(t);
  const tree = render(
    createElement(ChunkReloadBoundary, { fallback: "fallback" }, createElement(Boom, { error: new TypeError("boom") })),
  );
  assert.equal(env.reloads(), 0);
  assert.equal(env.store.size, 0);
  assert.equal(tree.toJSON(), "fallback");
});

test("ChunkReloadBoundary rethrows to the next boundary when there is no fallback", (t) => {
  const env = setup(t);
  const outer = render(
    createElement(
      ChunkReloadBoundary,
      { fallback: "outer fallback" },
      createElement(ChunkReloadBoundary, null, createElement(Boom, { error: new TypeError("boom") })),
    ),
  );
  assert.equal(env.reloads(), 0);
  assert.equal(outer.toJSON(), "outer fallback");
});

test("ChunkReloadBoundary honors a custom match", (t) => {
  const env = setup(t);
  render(
    createElement(
      ChunkReloadBoundary,
      { fallback: "fallback", match: (error: unknown) => error instanceof Error && error.message === "bundle missing" },
      createElement(Boom, { error: new Error("bundle missing") }),
    ),
  );
  assert.equal(env.reloads(), 1);
});

test("ChunkReloadBoundary treats a throwing match as a non-match", (t) => {
  const env = setup(t);
  const tree = render(
    createElement(
      ChunkReloadBoundary,
      { fallback: "fallback", match: () => { throw new Error("bad matcher"); } },
      createElement(Boom, { error: new Error("other") }),
    ),
  );
  assert.equal(env.reloads(), 0);
  assert.equal(tree.toJSON(), "fallback");
});

test("ChunkReloadBoundary records deployId and uses storageKey for the guard", (t) => {
  const env = setup(t);
  render(
    createElement(
      ChunkReloadBoundary,
      { fallback: "fallback", deployId: "2026-12-22.1", storageKey: "my-app:reloaded" },
      createElement(Boom, { error: chunkError() }),
    ),
  );
  assert.equal(env.reloads(), 1);
  assert.equal(env.store.get("my-app:reloaded"), "1");
  assert.equal(env.store.has("chunk-reload:once"), false);
  assert.deepEqual(JSON.parse(env.store.get("chunk-reload:deploy") ?? "null"), {
    previous: null,
    next: "2026-12-22.1",
  });
});

test("ChunkReloadBoundary never reloads when storage throws", (t) => {
  const env = setup(t, { storageThrows: true });
  const tree = render(
    createElement(ChunkReloadBoundary, { fallback: "fallback" }, createElement(Boom, { error: chunkError() })),
  );
  assert.equal(env.reloads(), 0);
  assert.equal(tree.toJSON(), "fallback");
});

test("the React helpers are safe without a window", (t) => {
  setup(t, { withWindow: false });
  function Probe() {
    useChunkReload();
    return null;
  }
  const hook = render(createElement(Probe));
  act(() => hook.unmount());
  const tree = render(
    createElement(ChunkReloadBoundary, { fallback: "fallback" }, createElement(Boom, { error: chunkError() })),
  );
  assert.equal(tree.toJSON(), "fallback");
});
