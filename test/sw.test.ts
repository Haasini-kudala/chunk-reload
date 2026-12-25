import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  installServiceWorkerChunkReload,
  updateServiceWorkers,
} from "../dist/sw.js";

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

function createFakeEnv() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const store = new Map<string, string>();
  let reloads = 0;

  const win = {
    addEventListener(type: string, fn: (event: unknown) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event: unknown) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string, event: unknown) {
      for (const fn of [...(listeners.get(type) ?? [])]) {
        fn(event);
      }
    },
  };

  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
  };

  const loc = {
    reload: () => {
      reloads += 1;
    },
  };

  return {
    win,
    storage,
    loc,
    store,
    listeners,
    get reloads() {
      return reloads;
    },
  };
}

function flush(ms = 15): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("package.json exports ./sw subpath and keeps sideEffects minimal", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(pkg.exports["./sw"], {
    types: "./dist/sw.d.ts",
    import: "./dist/sw.js",
  });
  assert.deepEqual(pkg.sideEffects, ["./dist/install-entry.js"]);
});

test("SSR and missing navigator.serviceWorker safely no-op", async (t) => {
  installGlobals(t, { window: undefined, navigator: undefined });
  const uninstall = installServiceWorkerChunkReload();
  assert.doesNotThrow(() => uninstall());
  await assert.doesNotReject(() => updateServiceWorkers());

  const env = createFakeEnv();
  installGlobals(t, {
    window: env.win,
    sessionStorage: env.storage,
    location: env.loc,
    navigator: {},
  });
  await assert.doesNotReject(() => updateServiceWorkers());
});

test("calls registration.update() and posts skip-waiting message before reloading once", async (t) => {
  const env = createFakeEnv();
  const events: string[] = [];
  const posted: unknown[] = [];

  const waitingWorker = {
    postMessage(msg: unknown) {
      events.push("postMessage");
      posted.push(msg);
    },
  };
  const registration: {
    waiting: typeof waitingWorker | null;
    update: () => Promise<void>;
  } = {
    waiting: null,
    async update() {
      events.push("update");
      registration.waiting = waitingWorker;
    },
  };

  const loc = {
    reload() {
      events.push("reload");
      env.loc.reload();
    },
  };

  installGlobals(t, {
    window: env.win,
    sessionStorage: env.storage,
    location: loc,
    navigator: {
      serviceWorker: {
        getRegistrations: async () => [registration],
      },
    },
  });

  const uninstall = installServiceWorkerChunkReload({
    skipWaitingMessage: { type: "CUSTOM_SKIP" },
  });
  try {
    env.win.dispatch("unhandledrejection", {
      reason: new TypeError("Failed to fetch dynamically imported module: /assets/app.js"),
    });
    await flush();

    assert.equal(env.reloads, 1);
    assert.deepEqual(events, ["update", "postMessage", "reload"]);
    assert.deepEqual(posted, [{ type: "CUSTOM_SKIP" }]);
    assert.equal(env.store.get("chunk-reload:once"), "1");

    // Subsequent chunk error must not reload again or re-trigger SW updates.
    env.win.dispatch("error", {
      error: Object.assign(new Error("Loading chunk 42 failed."), { name: "ChunkLoadError" }),
    });
    await flush();
    assert.equal(env.reloads, 1);
    assert.deepEqual(events, ["update", "postMessage", "reload"]);
  } finally {
    uninstall();
  }
  assert.equal(env.listeners.get("error")?.size ?? 0, 0);
  assert.equal(env.listeners.get("unhandledrejection")?.size ?? 0, 0);
  assert.equal(env.listeners.get("vite:preloadError")?.size ?? 0, 0);
});

test("rejected getRegistrations() and update() fall back cleanly to the single guarded reload", async (t) => {
  const env1 = createFakeEnv();
  installGlobals(t, {
    window: env1.win,
    sessionStorage: env1.storage,
    location: env1.loc,
    navigator: {
      serviceWorker: {
        getRegistrations: async () => {
          throw new Error("sw blocked");
        },
      },
    },
  });

  const uninstall1 = installServiceWorkerChunkReload();
  try {
    env1.win.dispatch("error", { message: "Loading chunk 7 failed." });
    await flush();
    assert.equal(env1.reloads, 1);
  } finally {
    uninstall1();
  }

  const env2 = createFakeEnv();
  const posted: unknown[] = [];
  installGlobals(t, {
    window: env2.win,
    sessionStorage: env2.storage,
    location: env2.loc,
    navigator: {
      serviceWorker: {
        getRegistrations: async () => [
          {
            update: async () => {
              throw new Error("offline");
            },
            waiting: {
              postMessage: (msg: unknown) => posted.push(msg),
            },
          },
        ],
      },
    },
  });

  const uninstall2 = installServiceWorkerChunkReload();
  try {
    let prevented = false;
    env2.win.dispatch("vite:preloadError", {
      payload: new Error("Failed to fetch dynamically imported module: /x.js"),
      preventDefault: () => {
        prevented = true;
      },
    });
    await flush();
    assert.equal(prevented, true);
    assert.deepEqual(posted, [{ type: "SKIP_WAITING" }]);
    assert.equal(env2.reloads, 1);
  } finally {
    uninstall2();
  }
});

test("timeoutMs unblocks hanging getRegistrations() and registration.update() so guarded reload still proceeds", async (t) => {
  const env1 = createFakeEnv();
  installGlobals(t, {
    window: env1.win,
    sessionStorage: env1.storage,
    location: env1.loc,
    navigator: {
      serviceWorker: {
        getRegistrations: () => new Promise(() => {}),
      },
    },
  });

  const uninstall1 = installServiceWorkerChunkReload({ timeoutMs: 20 });
  try {
    env1.win.dispatch("error", { message: "Loading chunk 1 failed." });
    await flush(50);
    assert.equal(env1.reloads, 1);
  } finally {
    uninstall1();
  }

  const env2 = createFakeEnv();
  installGlobals(t, {
    window: env2.win,
    sessionStorage: env2.storage,
    location: env2.loc,
    navigator: {
      serviceWorker: {
        getRegistrations: async () => [
          {
            update: () => new Promise(() => {}),
            waiting: null,
          },
        ],
      },
    },
  });

  const uninstall2 = installServiceWorkerChunkReload({ timeoutMs: 20 });
  try {
    env2.win.dispatch("error", { message: "Loading chunk 2 failed." });
    await flush(50);
    assert.equal(env2.reloads, 1);
  } finally {
    uninstall2();
  }
});

test("handles updateRegistrations: false, skipWaitingMessage: null, and skipWaitingMessage: undefined", async (t) => {
  let updateCalls = 0;
  const posted: unknown[] = [];
  installGlobals(t, {
    navigator: {
      serviceWorker: {
        getRegistrations: async () => [
          {
            update: async () => {
              updateCalls += 1;
            },
            waiting: {
              postMessage: (msg: unknown) => posted.push(msg),
            },
          },
        ],
      },
    },
  });

  await updateServiceWorkers({ updateRegistrations: false, skipWaitingMessage: null });
  assert.equal(updateCalls, 0);
  assert.deepEqual(posted, []);

  await updateServiceWorkers({ updateRegistrations: false, skipWaitingMessage: undefined });
  assert.equal(updateCalls, 0);
  assert.deepEqual(posted, [{ type: "SKIP_WAITING" }]);
});

test("synchronous throw from waiting.postMessage() still falls back to single guarded reload", async (t) => {
  const env = createFakeEnv();
  installGlobals(t, {
    window: env.win,
    sessionStorage: env.storage,
    location: env.loc,
    navigator: {
      serviceWorker: {
        getRegistrations: async () => [
          {
            update: async () => {},
            waiting: {
              postMessage: () => {
                throw new Error("InvalidStateError");
              },
            },
          },
        ],
      },
    },
  });

  const uninstall = installServiceWorkerChunkReload();
  try {
    env.win.dispatch("error", { message: "Loading chunk 9 failed." });
    await flush();
    assert.equal(env.reloads, 1);
  } finally {
    uninstall();
  }
});

test("deduplicates concurrent chunk errors in flight and cancels reload if uninstalled mid-recovery", async (t) => {
  const env1 = createFakeEnv();
  let getRegCalls1 = 0;
  let releaseUpdate1: () => void = () => {};
  installGlobals(t, {
    window: env1.win,
    sessionStorage: env1.storage,
    location: env1.loc,
    navigator: {
      serviceWorker: {
        getRegistrations: async () => {
          getRegCalls1 += 1;
          return [
            {
              update: () =>
                new Promise<void>((resolve) => {
                  releaseUpdate1 = resolve;
                }),
              waiting: null,
            },
          ];
        },
      },
    },
  });

  const uninstall1 = installServiceWorkerChunkReload();
  try {
    env1.win.dispatch("error", { message: "Loading chunk 10 failed." });
    env1.win.dispatch("error", { message: "Loading chunk 11 failed." });
    await flush();
    assert.equal(getRegCalls1, 1);
    assert.equal(env1.reloads, 0);

    releaseUpdate1();
    await flush();
    assert.equal(getRegCalls1, 1);
    assert.equal(env1.reloads, 1);
  } finally {
    uninstall1();
  }

  const env2 = createFakeEnv();
  let releaseUpdate2: () => void = () => {};
  installGlobals(t, {
    window: env2.win,
    sessionStorage: env2.storage,
    location: env2.loc,
    navigator: {
      serviceWorker: {
        getRegistrations: async () => [
          {
            update: () =>
              new Promise<void>((resolve) => {
                releaseUpdate2 = resolve;
              }),
            waiting: null,
          },
        ],
      },
    },
  });

  const uninstall2 = installServiceWorkerChunkReload();
  env2.win.dispatch("error", { message: "Loading chunk 12 failed." });
  await flush();
  uninstall2();
  releaseUpdate2();
  await flush();
  assert.equal(env2.reloads, 0);
});

test("non-chunk errors and throwing sessionStorage fail closed without calling getRegistrations or reloading", async (t) => {
  const env = createFakeEnv();
  let getRegCalls = 0;
  installGlobals(t, {
    window: env.win,
    sessionStorage: env.storage,
    location: env.loc,
    navigator: {
      serviceWorker: {
        getRegistrations: async () => {
          getRegCalls += 1;
          return [];
        },
      },
    },
  });

  const uninstall = installServiceWorkerChunkReload();
  try {
    env.win.dispatch("error", { error: new TypeError("Cannot read properties of undefined") });
    await flush();
    assert.equal(getRegCalls, 0);
    assert.equal(env.reloads, 0);
  } finally {
    uninstall();
  }

  const envBlocked = createFakeEnv();
  let blockedRegCalls = 0;
  installGlobals(t, {
    window: envBlocked.win,
    sessionStorage: {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    },
    location: envBlocked.loc,
    navigator: {
      serviceWorker: {
        getRegistrations: async () => {
          blockedRegCalls += 1;
          return [];
        },
      },
    },
  });

  const uninstallBlocked = installServiceWorkerChunkReload();
  try {
    envBlocked.win.dispatch("error", { message: "Loading chunk 13 failed." });
    await flush();
    assert.equal(blockedRegCalls, 0);
    assert.equal(envBlocked.reloads, 0);
  } finally {
    uninstallBlocked();
  }
});
