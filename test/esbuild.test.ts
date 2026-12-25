import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { build, context, type BuildOptions, type Plugin } from "esbuild";
import {
  chunkReloadEsbuildPlugin,
  type ChunkReloadEsbuildPluginOptions,
} from "chunk-reload/esbuild";

function project(t: TestContext, files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "chunk-reload-esbuild-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

async function bundle(
  dir: string,
  options?: ChunkReloadEsbuildPluginOptions,
  buildOptions: BuildOptions = {},
): Promise<string> {
  const { outputFiles } = await build({
    absWorkingDir: dir,
    entryPoints: ["app.js"],
    outdir: "out",
    bundle: true,
    logLevel: "silent",
    ...buildOptions,
    write: false,
    plugins: [...(buildOptions.plugins ?? []), chunkReloadEsbuildPlugin(options)],
  });
  return outputFiles.filter(file => file.path.endsWith(".js")).map(file => file.text).join("\n");
}

/** Run a bundle in a fake page and report what it set up. */
function run(code: string) {
  const listeners: string[] = [];
  const window: Record<string, unknown> = {
    addEventListener: (type: string) => listeners.push(type),
  };
  runInNewContext(code, { window });
  return { id: window.__CHUNK_RELOAD_DEPLOY_ID, listeners };
}

test("the esbuild subpath is exported with types and esbuild stays an optional peer", () => {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(packageJson.exports["./esbuild"], {
    types: "./dist/esbuild.d.ts",
    import: "./dist/esbuild.js",
  });
  assert.deepEqual(packageJson.typesVersions["*"].esbuild, ["dist/esbuild.d.ts"]);
  assert.ok(packageJson.peerDependencies.esbuild);
  assert.equal(packageJson.peerDependenciesMeta.esbuild.optional, true);
  assert.equal(packageJson.dependencies, undefined);
});

test("installs the listeners and a stable deploy ID by default", async t => {
  const files = { "app.js": "window.app = 1;" };
  const first = run(await bundle(project(t, files)));
  assert.match(String(first.id), /^[0-9a-f]{16}$/);
  assert.deepEqual(first.listeners, ["error", "unhandledrejection", "vite:preloadError"]);

  // The same sources in another folder are the same deploy.
  assert.equal(run(await bundle(project(t, files))).id, first.id);
  const changed = run(await bundle(project(t, { "app.js": "window.app = 2;" })));
  assert.notEqual(changed.id, first.id);
});

test("a change in a stylesheet alone changes the default deploy ID", async t => {
  const dir = project(t, { "app.js": 'import "./app.css";', "app.css": "a { color: red }" });
  const before = run(await bundle(dir)).id;
  writeFileSync(join(dir, "app.css"), "a { color: blue }");
  assert.notEqual(run(await bundle(dir)).id, before);
});

test("escapes an explicit deploy ID", async t => {
  const deployId = 'v1"\'\\</script>\u2028';
  const code = await bundle(project(t, { "app.js": "" }), { deployId });
  assert.equal(run(code).id, deployId);
  assert.ok(!code.includes("</script>"));
});

test("a blank deploy ID falls back to the fingerprint", async t => {
  const code = await bundle(project(t, { "app.js": "" }), { deployId: "  " });
  assert.match(String(run(code).id), /^[0-9a-f]{16}$/);
});

test("install: false injects only the deploy ID", async t => {
  const code = await bundle(project(t, { "app.js": "" }), { deployId: "v1", install: false });
  assert.deepEqual(run(code), { id: "v1", listeners: [] });
});

test("leaves disabled, unbundled and non-browser builds unchanged", async t => {
  const dir = project(t, { "app.js": "globalThis.app = 1;" });
  const plain = async (options: BuildOptions) => {
    const { outputFiles } = await build({
      absWorkingDir: dir, entryPoints: ["app.js"], outdir: "out", ...options, write: false,
    });
    return outputFiles[0].text;
  };
  assert.equal(await bundle(dir, { enabled: false }), await plain({ bundle: true }));
  for (const options of [{ platform: "node" }, { platform: "neutral" }, { bundle: false }] as BuildOptions[]) {
    assert.equal(await bundle(dir, {}, options), await plain({ bundle: true, ...options }));
  }
});

test("split entries share one deploy ID and keep the app's own inject files", async t => {
  const dir = project(t, {
    "app.js": 'import("./lazy.js");',
    "admin.js": 'import("./lazy.js");',
    "lazy.js": "export default 1;",
    "shim.js": "window.shim = true;",
  });
  const code = await bundle(dir, {}, {
    entryPoints: ["app.js", "admin.js"], format: "esm", splitting: true, inject: ["./shim.js"],
  });
  assert.equal(code.match(/__CHUNK_RELOAD_DEPLOY_ID = "[0-9a-f]{16}"/g)?.length, 1);
  assert.match(code, /window\.shim = true/);
});

test("works with other plugins and does not throw in a worker", async t => {
  const virtual: Plugin = {
    name: "virtual",
    setup(build) {
      build.onResolve({ filter: /^virtual$/ }, () => ({ path: "virtual", namespace: "virtual" }));
      build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents: "globalThis.app = 1;" }));
    },
  };
  const code = await bundle(project(t, { "app.js": 'import "virtual";' }), {}, { plugins: [virtual] });
  assert.match(String(run(code).id), /^[0-9a-f]{16}$/);
  const worker: Record<string, unknown> = {};
  runInNewContext(code, worker);
  assert.equal(worker.app, 1);
});

test("a watch rebuild gets a new deploy ID", async t => {
  const dir = project(t, { "app.js": "window.app = 1;" });
  const ctx = await context({
    absWorkingDir: dir, entryPoints: ["app.js"], outdir: "out", bundle: true, write: false,
    plugins: [chunkReloadEsbuildPlugin()],
  });
  t.after(() => ctx.dispose());
  const before = run((await ctx.rebuild()).outputFiles[0].text).id;
  writeFileSync(join(dir, "app.js"), "window.app = 2;");
  assert.notEqual(run((await ctx.rebuild()).outputFiles[0].text).id, before);
});

test("a build error is reported once", async t => {
  const dir = project(t, { "app.js": 'import "./missing.js";' });
  await assert.rejects(bundle(dir), (error: { errors: unknown[] }) => error.errors.length === 1);
});

test("rejects options of the wrong type before the build", () => {
  const plugin = chunkReloadEsbuildPlugin as (options: unknown) => unknown;
  assert.throws(() => plugin({ deployId: 42 }), /deployId must be a string/);
  assert.throws(() => plugin({ install: "no" }), /must be booleans/);
  assert.throws(() => plugin({ enabled: null }), /must be booleans/);
});
