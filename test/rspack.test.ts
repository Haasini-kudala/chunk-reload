import assert from "node:assert/strict";
import { test } from "node:test";
import { ChunkReloadRspackPlugin } from "chunk-reload/rspack";
import type { ChunkReloadRspackPluginOptions } from "chunk-reload/rspack";

function hook<T>() {
  const callbacks: ((data: T) => void)[] = [];
  return {
    tap(_name: string, callback: (data: T) => void) {
      callbacks.push(callback);
    },
    call(data: T) {
      for (const callback of callbacks) callback(data);
    },
  };
}

function fixture(bundler: "rspack" | "webpack" = "rspack") {
  const alterAssetTagGroups = hook<{ headTags: unknown[] }>();
  class HtmlRspackPlugin {
    static getCompilationHooks() {
      return { alterAssetTagGroups };
    }
  }
  class HtmlWebpackPlugin {
    static getHooks() {
      return { alterAssetTagGroups };
    }
  }
  const hooks = { afterEnvironment: hook<void>(), thisCompilation: hook<{ hash?: string | null }>() };
  const entry = { main: { import: ["./app.js"] }, other: { import: ["./other.js"] } };
  const compiler = {
    hooks,
    options: { entry, plugins: [bundler === "rspack" ? new HtmlRspackPlugin() : new HtmlWebpackPlugin()] },
  };
  function page() {
    const headTags: unknown[] = [];
    alterAssetTagGroups.call({ headTags });
    return headTags;
  }
  return { compiler, hooks, entry, page };
}

function deployTag(content: string) {
  return { tagName: "meta", voidTag: true, attributes: { name: "deploy-id", content } };
}

test("injects the final compilation hash and prepends the installer once per entry", () => {
  const { compiler, hooks, entry, page } = fixture();
  const installer = "chunk-reload/install";
  entry.main.import.push(installer, installer);
  new ChunkReloadRspackPlugin().apply(compiler);
  hooks.afterEnvironment.call();
  assert.deepEqual(entry.main.import, [installer, "./app.js"]);
  assert.deepEqual(entry.other.import, [installer, "./other.js"]);
  const compilation = { hash: "" };
  hooks.thisCompilation.call(compilation);
  compilation.hash = "abc123";
  assert.deepEqual(page(), [deployTag("abc123")]);
  assert.deepEqual(page(), [deployTag("abc123")]);
});

for (const bundler of ["rspack", "webpack"] as const) {
  test(`uses the ${bundler} HTML hooks and respects install: false`, () => {
    const { compiler, hooks, entry, page } = fixture(bundler);
    const options: ChunkReloadRspackPluginOptions = { deployId: 'a"&<>', install: false };
    new ChunkReloadRspackPlugin(options).apply(compiler);
    hooks.afterEnvironment.call();
    hooks.thisCompilation.call({ hash: "ignored" });
    assert.deepEqual(entry.main.import, ["./app.js"]);
    assert.deepEqual(entry.other.import, ["./other.js"]);
    assert.deepEqual(page(), [deployTag(bundler === "rspack" ? 'a"&<>' : "a&quot;&amp;&lt;&gt;")]);
  });
}

test("enabled: false leaves both entries and HTML alone", () => {
  const { compiler, hooks, entry, page } = fixture();
  new ChunkReloadRspackPlugin({ enabled: false }).apply(compiler);
  hooks.afterEnvironment.call();
  hooks.thisCompilation.call({ hash: "abc" });
  assert.deepEqual(entry.main.import, ["./app.js"]);
  assert.deepEqual(entry.other.import, ["./other.js"]);
  assert.deepEqual(page(), []);
});

test("a blank deploy ID falls back to the compilation hash", () => {
  const { compiler, hooks, page } = fixture();
  new ChunkReloadRspackPlugin({ deployId: "   " }).apply(compiler);
  hooks.thisCompilation.call({ hash: "fallback" });
  assert.deepEqual(page(), [deployTag("fallback")]);
});

test("rejects invalid options before compilation", () => {
  // @ts-expect-error Invalid JavaScript input
  assert.throws(() => new ChunkReloadRspackPlugin({ deployId: 42 }), /deployId/);
  // @ts-expect-error Invalid JavaScript input
  assert.throws(() => new ChunkReloadRspackPlugin({ enabled: "false" }), /enabled/);
});
