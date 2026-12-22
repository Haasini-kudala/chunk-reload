import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "..");
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const nodeCmd = process.execPath;

const cases = [
  { name: "no-vite", vite: null },
  { name: "vue-router-4", vueRouter: true, dependencies: ["vue-router@4"] },
  { name: "vite-5", vite: "5" },
  { name: "vite-6", vite: "6" },
  { name: "vite-7", vite: "7" },
  { name: "vite-8", vite: "8" },
  {
    name: "webpack-5",
    bundler: "webpack",
    dependencies: ["webpack@5", "html-webpack-plugin@5"],
    htmlImport: 'import HtmlPlugin from "html-webpack-plugin";',
  },
  {
    name: "rspack",
    bundler: "@rspack/core",
    dependencies: ["@rspack/core"],
    htmlImport: 'import { HtmlRspackPlugin as HtmlPlugin } from "@rspack/core";',
  },
];

const tempRoot = mkdtempSync(join(tmpdir(), "chunk-reload-pack-"));
try {
  // Pack the built package into tempRoot so the repo working tree stays clean.
  const packOutput = execFileSync(
    npmCmd,
    ["pack", "--pack-destination", tempRoot, "--silent"],
    { cwd: repoRoot, encoding: "utf8", shell: process.platform === "win32" },
  ).trim();
  const tarball = join(tempRoot, packOutput.split(/\r?\n/).pop());
  assert.ok(tarball.endsWith(".tgz"), `expected tarball name, got: ${packOutput}`);

  for (const scenario of cases) {
    const dir = join(tempRoot, scenario.name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: `smoke-${scenario.name}`, private: true, type: "module" }, null, 2),
    );

    const deps = [tarball];
    if (scenario.vite) {
      deps.push(`vite@${scenario.vite}`);
    } else {
      deps.push("typescript@^5.7.2", ...(scenario.dependencies ?? []));
      if (scenario.bundler) deps.push("@types/node@22");
    }

    // Plain npm install: no --force or --legacy-peer-deps.
    execFileSync(npmCmd, ["install", "--no-audit", "--no-fund", ...deps], {
      cwd: dir,
      stdio: "inherit",
      shell: process.platform === "win32",
    });

    // These entrypoints must import cleanly in Node without a window global.
    const ssrCheck = [
      'import { installChunkReload } from "chunk-reload";',
      'import "chunk-reload/install";',
      'const off = installChunkReload();',
      'if (typeof off !== "function") throw new Error("expected noop uninstall function");',
      "off();",
    ];
    if (scenario.name === "no-vite") {
      ssrCheck.push(
        'import assert from "node:assert/strict";',
        'assert.throws(() => import.meta.resolve("vue-router"), { code: "ERR_MODULE_NOT_FOUND" });',
      );
    }
    if (scenario.vueRouter) {
      ssrCheck.push(
        'import { createMemoryHistory, createRouter } from "vue-router";',
        'import { installVueRouterChunkReload } from "chunk-reload/vue";',
        "const router = createRouter({ history: createMemoryHistory(), routes: [] });",
        'router.onError = () => { throw new Error("unexpected Vue Router subscription during SSR"); };',
        "const offVue = installVueRouterChunkReload(router);",
        "offVue();",
      );
    }
    execFileSync(
      nodeCmd,
      ["--input-type=module", "-e", ssrCheck.join("\n")],
      { cwd: dir, stdio: "inherit" },
    );

    if (!scenario.vite) {
      // Type-check the package exports with skipLibCheck off and no Vite installed.
      const typeCheck = [
        'import { installChunkReload } from "chunk-reload";',
        "const stop: () => void = installChunkReload();",
        "stop();",
      ];
      if (scenario.bundler) {
        typeCheck.push(
          `import type { Configuration } from "${scenario.bundler}";`,
          'import { chunkReloadWebpackPlugin } from "chunk-reload/webpack";',
          'const config: Configuration = { plugins: [chunkReloadWebpackPlugin()] };',
        );
      }
      if (scenario.vueRouter) {
        typeCheck.push(
          'import type { Router } from "vue-router";',
          'import { installVueRouterChunkReload } from "chunk-reload/vue";',
          "declare const router: Router;",
          "const stopVue: () => void = installVueRouterChunkReload(router);",
          "stopVue();",
          "installVueRouterChunkReload(router, { onBeforeReload() {} });",
        );
      }
      writeFileSync(join(dir, "check.ts"), typeCheck.join("\n"));
      writeFileSync(
        join(dir, "tsconfig.json"),
        JSON.stringify(
          {
            compilerOptions: {
              noEmit: true,
              strict: true,
              module: "NodeNext",
              moduleResolution: "NodeNext",
              types: scenario.bundler ? ["node"] : [],
              skipLibCheck: false,
            },
            files: ["check.ts"],
          },
          null,
          2,
        ),
      );
      execFileSync(
        nodeCmd,
        [join("node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"],
        { cwd: dir, stdio: "inherit" },
      );
      if (!scenario.bundler) {
        console.log(`PASS ${scenario.name} (install + SSR import + tsc --skipLibCheck=false)`);
        continue;
      }

      // Use the real bundler's Node API in production mode, with no manual installer import.
      writeFileSync(join(dir, "entry.js"), 'console.log("smoke");');
      execFileSync(
        nodeCmd,
        [
          "--input-type=module",
          "-e",
          [
            scenario.bundler === "webpack"
              ? 'import build from "webpack";'
              : 'import { rspack as build } from "@rspack/core";',
            scenario.htmlImport,
            'import { chunkReloadWebpackPlugin } from "chunk-reload/webpack";',
            'await new Promise((resolve, reject) => {',
            '  const compiler = build({',
            '    mode: "production", entry: "./entry.js",',
            '    output: { filename: "bundle.js" },',
            '    plugins: [new HtmlPlugin(), chunkReloadWebpackPlugin()],',
            '  });',
            '  compiler.run((error, stats) => {',
            '    compiler.close(closeError => {',
            '      if (error || closeError) reject(error || closeError);',
            '      else if (stats.hasErrors()) reject(new Error(stats.toString()));',
            '      else resolve();',
            '    });',
            '  });',
            '});',
          ].join("\n"),
        ],
        { cwd: dir, stdio: "inherit" },
      );
      const html = readFileSync(join(dir, "dist", "index.html"), "utf8");
      // Bundlers may reorder attributes or omit their quotes in production.
      const deployTag = html.match(/<meta\b[^>]*\sname=(?:"deploy-id"|'deploy-id'|deploy-id)(?=\s|\/?>)[^>]*>/i);
      assert.ok(deployTag, `${scenario.name}: missing deploy-id meta tag`);
      assert.match(deployTag[0], /\scontent=(?:"[^"]+"|'[^']+'|[^\s"'<>]+)(?=\s|\/?>)/, `${scenario.name}: empty deploy-id`);
      const bundle = readFileSync(join(dir, "dist", "bundle.js"), "utf8");
      assert.match(bundle, /addEventListener\(["']unhandledrejection["']/, `${scenario.name}: missing reload listener`);
      assert.match(bundle, /chunk-reload:once/, `${scenario.name}: missing reload guard`);
      console.log(`PASS ${scenario.name} (install + SSR import + tsc + production build)`);
      continue;
    }

    // Vite production build check: HTML must contain a deploy-id meta tag.
    writeFileSync(
      join(dir, "index.html"),
      '<!doctype html><html><head></head><body><script type="module" src="/entry.js"></script></body></html>',
    );
    writeFileSync(join(dir, "entry.js"), 'console.log("smoke");');
    execFileSync(
      nodeCmd,
      [
        "--input-type=module",
        "-e",
        [
          'import { build } from "vite";',
          'import { chunkReloadPlugin } from "chunk-reload/vite";',
          'await build({ logLevel: "silent", plugins: [chunkReloadPlugin()], build: { outDir: "dist" } });',
        ].join("\n"),
      ],
      { cwd: dir, stdio: "inherit" },
    );
    const html = readFileSync(join(dir, "dist", "index.html"), "utf8");
    assert.match(html, /<meta name="deploy-id" content="[^"]+"/, `${scenario.name}: missing deploy-id meta tag`);
    console.log(`PASS ${scenario.name} (install + SSR import + Vite build)`);
  }
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
