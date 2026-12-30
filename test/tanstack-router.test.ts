import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { handleTanStackRouterChunkError } from "chunk-reload/tanstack-router";
import { readDeployTransition } from "../dist/index.js";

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
  let reloads = 0;
  setGlobal(t, "window", { __CHUNK_RELOAD_DEPLOY_ID: "new" });
  setGlobal(t, "sessionStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  setGlobal(t, "location", { reload: () => { reloads++; } });
  return { data, get reloads() { return reloads; } };
}

const chunkError = new TypeError("Failed to fetch dynamically imported module: /assets/posts.js");

test("the tanstack-router subpath is exported without dependencies", () => {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(packageJson.exports["./tanstack-router"], {
    types: "./dist/tanstack-router.d.ts",
    import: "./dist/tanstack-router.js",
  });
  assert.equal(packageJson.dependencies, undefined);
});

test("a chunk error reloads once, records the deploy and runs onBeforeReload", t => {
  const page = browser(t);
  page.data.set("chunk-reload:deploy", JSON.stringify({ previous: null, next: "old" }));
  const before: unknown[] = [];
  const options = { onBeforeReload: (context: unknown) => before.push([context, page.reloads]) };

  assert.equal(handleTanStackRouterChunkError(chunkError, options), true);
  assert.equal(handleTanStackRouterChunkError(chunkError, options), false);
  assert.equal(page.reloads, 1);
  assert.equal(page.data.get("chunk-reload:once"), "1");
  assert.deepEqual(readDeployTransition(), { previous: "old", next: "new" });
  assert.deepEqual(before, [[{ error: chunkError, previousDeployId: "old", nextDeployId: "new" }, 0]]);
});

test("nested causes reload; route errors do not", t => {
  const page = browser(t);
  for (const error of [{ status: 404 }, new Error("loader failed"), null, undefined, "text"]) {
    assert.equal(handleTanStackRouterChunkError(error), false);
  }
  assert.equal(page.reloads, 0);
  assert.equal(page.data.size, 0);
  const wrapped = new Error("route failed", { cause: new Error("lazy", { cause: chunkError }) });
  assert.equal(handleTanStackRouterChunkError(wrapped), true);
  assert.equal(page.reloads, 1);
});

test("custom match reloads, and an already-spent guard is respected", t => {
  const page = browser(t);
  const custom = new Error("bundle missing");
  const options = { match: (error: unknown) => error === custom };
  // Same deploy ID already reloaded for: the once flag and seen list must block.
  page.data.set("chunk-reload:once", "1");
  page.data.set("chunk-reload:deploy", JSON.stringify({ previous: null, next: "new" }));
  page.data.set("chunk-reload:seen", JSON.stringify(["new"]));
  assert.equal(handleTanStackRouterChunkError(custom, options), false);
  page.data.clear();
  assert.equal(handleTanStackRouterChunkError(custom, options), true);
  assert.equal(page.reloads, 1);
});

test("a chunk TanStack Router already reloaded for is not reloaded again", t => {
  const page = browser(t);
  page.data.set(`tanstack_router_reload:${chunkError.message}`, "1");
  assert.equal(handleTanStackRouterChunkError(chunkError), false);
  assert.equal(page.reloads, 0);
  assert.equal(page.data.has("chunk-reload:once"), false);
});

test("SSR never touches browser globals", t => {
  setGlobal(t, "window", undefined);
  setGlobal(t, "sessionStorage", { getItem: () => assert.fail("unexpected storage access") });
  assert.equal(handleTanStackRouterChunkError(chunkError), false);
});

for (const [description, storage] of [
  ["missing", undefined],
  ["unreadable", { getItem() { throw new Error("blocked"); } }],
  ["unwritable", { getItem: () => null, setItem() { throw new Error("blocked"); } }],
] as const) {
  test(`returns false with ${description} sessionStorage`, t => {
    setGlobal(t, "window", {});
    setGlobal(t, "sessionStorage", storage);
    setGlobal(t, "location", { reload: () => assert.fail("unexpected reload") });
    assert.equal(handleTanStackRouterChunkError(chunkError), false);
  });
}
