import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createAngularChunkErrorHandler } from "chunk-reload/angular";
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

const chunkError = new TypeError("Failed to fetch dynamically imported module");

test("direct Angular errors share the guard and record the deploy transition", t => {
  const page = browser(t);
  page.data.set("chunk-reload:deploy", JSON.stringify({ previous: null, next: "old" }));
  const forwarded: unknown[] = [];
  const before: unknown[] = [];
  const handler = createAngularChunkErrorHandler({
    onError: error => forwarded.push(error),
    onBeforeReload: context => before.push([context, page.reloads]),
  });
  handler.handleError(chunkError);
  handler.handleError(chunkError);
  assert.equal(page.reloads, 1);
  assert.equal(page.data.get("chunk-reload:once"), "1");
  assert.deepEqual(readDeployTransition(), { previous: "old", next: "new" });
  assert.deepEqual(before, [[{ error: chunkError, previousDeployId: "old", nextDeployId: "new" }, 0]]);
  assert.deepEqual(forwarded, [chunkError]);
});

test("Zone rejection with nested causes reloads; unrelated errors retain their wrapper", t => {
  const page = browser(t);
  const forwarded: unknown[] = [];
  const handler = createAngularChunkErrorHandler({ onError: e => forwarded.push(e) });
  const unrelated = { rejection: new Error("ordinary application error") };
  handler.handleError(unrelated);
  assert.equal(page.reloads, 0);
  assert.equal(forwarded[0], unrelated);

  const wrapped = { rejection: new Error("wrapper", { cause: { cause: chunkError } }) };
  handler.handleError(wrapped);
  assert.equal(page.reloads, 1);
  handler.handleError(wrapped);
  assert.equal(forwarded[1], wrapped);
});

test("custom match sees the Zone rejection; an already-spent global guard is respected", t => {
  const page = browser(t);
  const custom = new Error("custom asset failure");
  const handler = createAngularChunkErrorHandler({ match: e => e === custom, onError: () => {} });
  // Same deploy ID already reloaded for: the once flag and seen list must block.
  page.data.set("chunk-reload:once", "1");
  page.data.set("chunk-reload:deploy", JSON.stringify({ previous: null, next: "new" }));
  page.data.set("chunk-reload:seen", JSON.stringify(["new"]));
  handler.handleError({ rejection: custom });
  assert.equal(page.reloads, 0);
  page.data.clear();
  handler.handleError({ rejection: custom });
  assert.equal(page.reloads, 1);
});

test("SSR forwards without touching browser recovery; unconfigured errors remain visible", t => {
  setGlobal(t, "window", undefined);
  const log = t.mock.method(console, "error", () => {});
  createAngularChunkErrorHandler().handleError(chunkError);
  assert.deepEqual(log.mock.calls[0]?.arguments, [chunkError]);
});

for (const [description, storage] of [
  ["missing", undefined],
  ["unreadable", { getItem() { throw new Error("blocked"); } }],
  ["unwritable", { getItem: () => null, setItem() { throw new Error("blocked"); } }],
] as const) {
  test(`Angular forwards the original error with ${description} sessionStorage`, t => {
    setGlobal(t, "window", {});
    setGlobal(t, "sessionStorage", storage);
    setGlobal(t, "location", { reload: () => assert.fail("unexpected reload") });
    const error = { rejection: chunkError };
    const forwarded: unknown[] = [];
    createAngularChunkErrorHandler({ onError: e => forwarded.push(e) }).handleError(error);
    assert.deepEqual(forwarded, [error]);
  });
}
