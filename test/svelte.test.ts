import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { createSvelteKitHooks } from "chunk-reload/svelte";

const failure = new TypeError("Failed to fetch dynamically imported module: /route.js");
const navigation = { error: new Error("navigation failed", { cause: failure }), event: {} };

function browser(t: TestContext) {
  const target = new EventTarget();
  const values = new Map<string, string>();
  let count = 0;
  let blocked = false;
  const mocks = {
    window: target,
    location: { reload() { count++; } },
    sessionStorage: {
      getItem: (key: string) => {
        if (blocked) throw new Error("Storage is blocked");
        return values.get(key) ?? null;
      },
      setItem: (key: string, value: string) => values.set(key, value),
    },
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return {
    values, get reloads() { return count; }, block() { blocked = true; },
    preload(payload: unknown) {
      const event = Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload });
      target.dispatchEvent(event);
      return event;
    },
  };
}

test("SvelteKit hooks ship as a typed, SSR-safe subpath", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(pkg.exports["./svelte"], { types: "./dist/svelte.d.ts", import: "./dist/svelte.js" });
  let calls = 0;
  const hooks = createSvelteKitHooks({ handleError: (input: typeof navigation) => {
    calls++;
    assert.equal(input, navigation);
    return { message: "fallback" };
  } });
  hooks.init();
  assert.deepEqual(hooks.handleError(navigation), { message: "fallback" });
  assert.equal(calls, 1);
});

test("navigation errors reload once, then forward the original input and result", t => {
  const page = browser(t);
  const calls: unknown[] = [];
  const fallback = Promise.resolve({ message: "report sent" });
  const hooks = createSvelteKitHooks({
    onBeforeReload: ({ error }) => calls.push(error),
    handleError: (input: typeof navigation) => { calls.push(input); return fallback; },
  });
  const unrelated = { error: new Error("bad request"), event: {} };
  assert.equal(hooks.handleError(unrelated), fallback);
  assert.equal(page.values.size, 0);
  assert.equal(hooks.handleError(navigation), undefined);
  assert.equal(page.values.get("chunk-reload:once"), "1");
  assert.equal(hooks.handleError(navigation), fallback);
  assert.equal(page.reloads, 1);
  assert.deepEqual(calls, [unrelated, navigation.error, navigation]);
});

test("Vite preloads and the navigation hook use the same options and guard", t => {
  const page = browser(t);
  const calls: unknown[] = [];
  const custom = new Error("app-specific failed import");
  const hooks = createSvelteKitHooks({
    storageKey: "app:once", match: error => error === custom,
    onBeforeReload: ({ error }) => calls.push(error), handleError: () => "forwarded",
  });
  hooks.init();
  hooks.init();
  assert.equal(page.preload(new Error("unrelated")).defaultPrevented, false);
  const first = page.preload(failure);
  assert.equal(first.defaultPrevented, true);
  assert.deepEqual(calls, [first]);
  assert.equal(page.values.get("app:once"), "1");
  assert.equal(page.values.has("chunk-reload:once"), false);
  assert.equal(hooks.handleError(navigation), "forwarded");
  assert.equal(page.preload(failure).defaultPrevented, false);
  page.values.clear();
  hooks.handleError({ error: custom });
  assert.equal(page.preload(failure).defaultPrevented, false);
  assert.equal(page.reloads, 2);
});

test("blocked storage leaves both SvelteKit and Vite in charge", t => {
  const page = browser(t);
  page.block();
  const hooks = createSvelteKitHooks({ handleError: () => "normal handling" });
  hooks.init();
  assert.equal(page.preload(failure).defaultPrevented, false);
  assert.equal(hooks.handleError(navigation), "normal handling");
  assert.equal(page.reloads, 0);
});

test("SvelteKit 3 forwards expected HTTP errors without trying to recover", t => {
  const page = browser(t);
  const input = { kind: "app", error: { status: 404, message: "Failed to load chunk" } };
  const hooks = createSvelteKitHooks({ handleError: (value: typeof input) => value });
  assert.equal(hooks.handleError(input), input);
  assert.equal(page.values.size, 0);
});

test("without an app hook, unexpected errors keep SvelteKit's console reporting", t => {
  browser(t);
  const logged = t.mock.method(console, "error", () => {});
  const hooks = createSvelteKitHooks();
  const ordinary = new Error("offline profile");
  hooks.handleError({ error: ordinary });
  hooks.handleError({ kind: "framework", error: { status: 404, message: "not found" } });
  assert.deepEqual(logged.mock.calls.map(call => call.arguments), [[ordinary]]);
});

test("apps with required error fields can choose their recovery return value", t => {
  const page = browser(t);
  const hooks = createSvelteKitHooks({ storageKey: "app:once" });
  hooks.init();
  const forwarding = { incident: "app-error", message: "fallback" };
  let forwards = 0;
  function handleError(input: { error: unknown; kind?: string }): { incident: string; message?: string } {
    if (hooks.reloadOnError(input)) return { incident: "chunk-reload" };
    forwards++;
    return forwarding;
  }
  assert.deepEqual(handleError(navigation), { incident: "chunk-reload" });
  assert.equal(page.values.get("app:once"), "1");
  assert.equal(forwards, 0);
  assert.equal(handleError(navigation), forwarding);
  assert.equal(handleError({ error: new Error("unrelated") }), forwarding);
  assert.equal(page.preload(failure).defaultPrevented, false);
  assert.equal(page.reloads, 1);
  assert.equal(forwards, 2);
});

test("reloadOnError leaves expected HTTP errors and SSR untouched", t => {
  const hooks = createSvelteKitHooks();
  assert.equal(hooks.reloadOnError(navigation), false);
  const page = browser(t);
  assert.equal(hooks.reloadOnError({ kind: "app", error: { message: "Failed to load chunk" } }), false);
  assert.equal(page.values.size, 0);
  page.block();
  assert.equal(hooks.reloadOnError(navigation), false);
  assert.equal(page.reloads, 0);
});
