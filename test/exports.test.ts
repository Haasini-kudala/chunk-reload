import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  default as rootInstall,
  CHUNK_LOAD_MESSAGES as rootMessages,
  installChunkReload,
  isChunkLoadFailure,
} from "../dist/index.js";
import { CHUNK_LOAD_MESSAGES as detectMessages } from "../src/detect.ts";

test("package root re-exports CHUNK_LOAD_MESSAGES", () => {
  assert.deepEqual([...rootMessages], [...detectMessages]);
});

test("package root exposes the same installer under its default and named exports", () => {
  assert.equal(typeof installChunkReload, "function");
  assert.equal(rootInstall, installChunkReload);
});

test("package root exposes a working chunk-load detector", () => {
  assert.equal(typeof isChunkLoadFailure, "function");
  assert.equal(isChunkLoadFailure(new Error("Loading chunk 9 failed")), true);
  assert.equal(isChunkLoadFailure(new Error("Failed to fetch")), false);
});

test("only the public install entry is declared side-effectful", () => {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

  assert.deepEqual(packageJson.sideEffects, [packageJson.exports["./install"].import]);
});

test("the react subpath is exported with types and react stays an optional peer", () => {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

  assert.deepEqual(packageJson.exports["./react"], {
    types: "./dist/react.d.ts",
    import: "./dist/react.js",
  });
  assert.equal(packageJson.peerDependenciesMeta.react.optional, true);
  assert.equal(packageJson.dependencies, undefined);
});
