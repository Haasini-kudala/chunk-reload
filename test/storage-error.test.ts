import assert from "node:assert/strict";
import { test } from "node:test";

test("throwing sessionStorage does not reload or throw", async (t) => {
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  let reloads = 0;
  let getItemCalls = 0;
  let setItemCalls = 0;
  let getItemImpl: (key: string) => string | null = () => {
    throw new DOMException("Storage access blocked", "SecurityError");
  };
  let setItemImpl: (key: string, value: string) => void = () => {};

  const globals = {
    window: {
      addEventListener(type: string, listener: (event: unknown) => void) {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      },
      removeEventListener(type: string, listener: (event: unknown) => void) {
        listeners.set(
          type,
          (listeners.get(type) ?? []).filter((l) => l !== listener),
        );
      },
    },
    document: undefined,
    sessionStorage: {
      getItem: (key: string) => {
        getItemCalls += 1;
        return getItemImpl(key);
      },
      setItem: (key: string, value: string) => {
        setItemCalls += 1;
        setItemImpl(key, value);
      },
    },
    location: { reload: () => { reloads += 1; } },
  };
  let uninstall = () => {};
  const previousDescriptors = new Map();
  t.after(() => {
    uninstall();
    for (const [key, previous] of previousDescriptors) {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  for (const [key, value] of Object.entries(globals)) {
    previousDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  const { installChunkReload } = await import("../dist/install.js");
  uninstall = installChunkReload();
  const fire = (type: string, event: unknown) => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };

  const failure = new Error("Loading chunk 9 failed.");
  failure.name = "ChunkLoadError";

  await t.test("when sessionStorage.getItem throws, listener does not throw or reload", () => {
    getItemImpl = () => {
      throw new DOMException("Storage access blocked", "SecurityError");
    };
    setItemImpl = () => {};
    assert.doesNotThrow(() => fire("error", { error: failure }));
    assert.doesNotThrow(() => fire("unhandledrejection", { reason: failure }));
    assert.equal(reloads, 0);
    assert.ok(getItemCalls > 0);
  });

  await t.test("when sessionStorage.setItem throws, listener does not throw or reload", () => {
    getItemImpl = () => null;
    setItemImpl = () => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };
    assert.doesNotThrow(() => fire("error", { error: failure }));
    assert.doesNotThrow(() => fire("unhandledrejection", { reason: failure }));
    assert.equal(reloads, 0);
    assert.ok(setItemCalls > 0);
  });
});
test("vite:preloadError does not preventDefault when sessionStorage throws", async (t) => {
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  let reloads = 0;
  let getItemCalls = 0;
  let setItemCalls = 0;
  let preventDefaults = 0;
  let getItemImpl: (key: string) => string | null = () => null;
  let setItemImpl: (key: string, value: string) => void = () => {};

  const globals = {
    window: {
      addEventListener(type: string, listener: (event: unknown) => void) {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      },
      removeEventListener(type: string, listener: (event: unknown) => void) {
        listeners.set(
          type,
          (listeners.get(type) ?? []).filter((l) => l !== listener),
        );
      },
    },
    document: undefined,
    sessionStorage: {
      getItem: (key: string) => {
        getItemCalls += 1;
        return getItemImpl(key);
      },
      setItem: (key: string, value: string) => {
        setItemCalls += 1;
        setItemImpl(key, value);
      },
    },
    location: { reload: () => { reloads += 1; } },
  };
  let uninstall = () => {};
  const previousDescriptors = new Map();
  t.after(() => {
    uninstall();
    for (const [key, previous] of previousDescriptors) {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  for (const [key, value] of Object.entries(globals)) {
    previousDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  const { installChunkReload } = await import("../dist/install.js");
  uninstall = installChunkReload();
  assert.equal(listeners.get("vite:preloadError")?.length, 1);
  const firePreloadError = () => {
    const event = {
    payload: new TypeError(
      "Failed to fetch dynamically imported module: https://example.com/a.js",
    ),
    preventDefault: () => { preventDefaults += 1; } };
    for (const listener of listeners.get("vite:preloadError") ?? []) listener(event);
  };

  await t.test("when sessionStorage.getItem throws", () => {
    getItemImpl = () => {
      throw new DOMException("Storage access blocked", "SecurityError");
    };
    setItemImpl = () => {};
    assert.doesNotThrow(firePreloadError);
    assert.equal(reloads, 0);
    assert.equal(preventDefaults, 0);
    assert.equal(getItemCalls, 1);
    assert.equal(setItemCalls, 0);
  });

  await t.test("when sessionStorage.setItem throws", () => {
    getItemImpl = () => null;
    setItemImpl = () => {
      throw new DOMException("Storage access blocked", "SecurityError");
    };
    assert.doesNotThrow(firePreloadError);
    assert.equal(reloads, 0);
    assert.equal(preventDefaults, 0);
    assert.equal(getItemCalls, 3);
    assert.equal(setItemCalls, 1);
  });
});
