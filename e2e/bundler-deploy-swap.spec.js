import { expect, test as base } from "@playwright/test";
import { readFile, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import webpack from "webpack";
import HtmlWebpackPlugin from "html-webpack-plugin";
import { HtmlRspackPlugin, rspack } from "@rspack/core";
import { ChunkReloadRspackPlugin } from "chunk-reload/rspack";
import { chunkReloadWebpackPlugin } from "chunk-reload/webpack";

const bundlers = [
  {
    name: "Webpack",
    compile: webpack,
    DefinePlugin: webpack.DefinePlugin,
    HtmlPlugin: HtmlWebpackPlugin,
    reloadPlugin: chunkReloadWebpackPlugin,
  },
  {
    name: "Rspack",
    compile: rspack,
    DefinePlugin: rspack.DefinePlugin,
    HtmlPlugin: HtmlRspackPlugin,
    reloadPlugin: () => new ChunkReloadRspackPlugin(),
  },
];

async function build(bundler, dir, label) {
  const stats = await new Promise((resolve, reject) => {
    bundler.compile({
      mode: "production",
      context: join(import.meta.dirname, "bundler-app"),
      entry: "./main.js",
      output: {
        path: dir,
        filename: "[name].[contenthash].js",
        chunkFilename: "[name].[contenthash].js",
        publicPath: "/",
      },
      plugins: [
        new bundler.DefinePlugin({ DEPLOY_LABEL: JSON.stringify(label) }),
        new bundler.HtmlPlugin({ templateContent: "<!doctype html><html><head></head><body><button>Load</button><output></output></body></html>" }),
        bundler.reloadPlugin(),
      ],
    }, (error, result) => {
      if (error) reject(error);
      else if (result.hasErrors()) reject(new Error(result.toString({ all: false, errors: true })));
      else resolve(result);
    });
  });
  return { dir, id: stats.hash, lazy: stats.compilation.namedChunks.get("lazy").files.values().next().value };
}

// Switch the document root, not the responses: stale hashed URLs really are absent.
const test = base.extend({
  site: async ({}, use) => {
    let dir;
    const requests = [];
    const server = createServer(async (req, res) => {
      const path = new URL(req.url, "http://localhost").pathname;
      const name = path === "/" ? "index.html" : path.slice(1);
      let status = 404, body = "Not found";
      if (/^(index\.html|[\w.-]+\.js)$/.test(name)) {
        try {
          body = await readFile(join(dir, name));
          status = 200;
        } catch (error) {
          if (error.code !== "ENOENT") status = 500;
        }
      }
      requests.push({ path, status });
      res.writeHead(status, {
        "Content-Type": status !== 200 ? "text/plain" : name.endsWith(".js") ? "text/javascript" : "text/html",
        "Cache-Control": "no-store",
      }).end(body);
    });
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    try {
      await use({ url: `http://127.0.0.1:${server.address().port}`, serve: (build) => { dir = build.dir; }, requests });
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  },
});

async function clickAndWaitForReload(page) {
  await Promise.all([
    page.waitForEvent("framenavigated", frame => frame === page.mainFrame()),
    page.getByRole("button", { name: "Load" }).click(),
  ]);
  await page.waitForLoadState();
  expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
}

for (const bundler of bundlers) {
  test(`a stale ${bundler.name} production chunk reloads once into the new deploy`, async ({ page, site }, info) => {
    const a = await build(bundler, info.outputPath("a"), "A");
    const b = await build(bundler, info.outputPath("b"), "B");
    expect(a.lazy).not.toBe(b.lazy);
    expect(a.id).not.toBe(b.id);

    site.serve(a);
    await page.goto(site.url);
    const meta = page.locator('meta[name="deploy-id"]');
    await expect(meta).toHaveAttribute("content", a.id);
    site.serve(b);
    await clickAndWaitForReload(page);
    await expect(meta).toHaveAttribute("content", b.id);
    await page.getByRole("button", { name: "Load" }).click();
    await expect(page.locator("output")).toHaveText("B");

    // Written before navigation: the failing document knows A, not the future B.
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy"))))
      .toEqual({ previous: null, next: a.id });
    expect(site.requests.filter(r => r.path === "/" || r.path.startsWith("/lazy."))).toEqual([
      { path: "/", status: 200 }, { path: "/" + a.lazy, status: 404 },
      { path: "/", status: 200 }, { path: "/" + b.lazy, status: 200 },
    ]);
  });

  test(`a persistently missing ${bundler.name} chunk cannot reload the same tab twice`, async ({ page, site }, info) => {
    const a = await build(bundler, info.outputPath("incomplete"), "A");
    await unlink(join(a.dir, a.lazy));
    site.serve(a);
    await page.goto(site.url);
    await clickAndWaitForReload(page);
    await expect(page.locator('meta[name="deploy-id"]')).toHaveAttribute("content", a.id);

    // The installer is already listening. Observe whether it starts another
    // navigation or lets the rejected import reach the app, without a sleep.
    const outcome = await page.evaluate(() => new Promise(resolve => {
      window.navigation.addEventListener("navigate", () => resolve("navigated"), { once: true });
      window.addEventListener("unhandledrejection", e => resolve(e.reason.name), { once: true });
      document.querySelector("button").click();
    }));
    expect(outcome).toBe("ChunkLoadError");
    expect(site.requests.filter(r => r.path === "/" || r.path.startsWith("/lazy."))).toEqual([
      { path: "/", status: 200 }, { path: "/" + a.lazy, status: 404 },
      { path: "/", status: 200 }, { path: "/" + a.lazy, status: 404 },
    ]);
  });
}
