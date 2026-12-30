import { expect, test as base } from "@playwright/test";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, join } from "node:path";
import * as esbuild from "esbuild";
import { chunkReloadEsbuildPlugin } from "chunk-reload/esbuild";

async function build(dir, label) {
  const result = await esbuild.build({
    absWorkingDir: join(import.meta.dirname, "esbuild-app"),
    entryPoints: ["main.js"],
    outdir: dir,
    bundle: true,
    splitting: true,
    format: "esm",
    minify: true,
    metafile: true,
    entryNames: "[name]-[hash]",
    chunkNames: "[name]-[hash]",
    define: { DEPLOY_LABEL: JSON.stringify(label) },
    plugins: [chunkReloadEsbuildPlugin()],
  });
  const output = (entryPoint) => basename(
    Object.entries(result.metafile.outputs)
      .find(([, info]) => info.entryPoint === entryPoint)[0],
  );
  // esbuild has no HTML output, so the fixture page references the hashed
  // entry the build actually emitted.
  await writeFile(join(dir, "index.html"),
    `<!doctype html><html><head></head><body><button>Load</button><output></output>` +
    `<script type="module" src="/${output("main.js")}"></script></body></html>`);
  return { dir, lazy: output("lazy.js") };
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
  await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
  await Promise.all([
    page.waitForEvent("framenavigated", frame => frame === page.mainFrame()),
    page.getByRole("button", { name: "Load" }).click(),
  ]);
  await page.waitForLoadState();
  expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
  await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
}

const deployId = (page) => page.evaluate(() => window.__CHUNK_RELOAD_DEPLOY_ID);

test("a stale esbuild production chunk reloads once into the new deploy", async ({ page, site }, info) => {
  const a = await build(info.outputPath("a"), "A");
  const b = await build(info.outputPath("b"), "B");
  expect(a.lazy).not.toBe(b.lazy);

  site.serve(a);
  await page.goto(site.url);
  await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
  const aId = await deployId(page);
  expect(aId).toMatch(/^[0-9a-f]{16}$/);
  site.serve(b);
  await clickAndWaitForReload(page);
  const bId = await deployId(page);
  expect(bId).toMatch(/^[0-9a-f]{16}$/);
  expect(bId).not.toBe(aId);
  await page.getByRole("button", { name: "Load" }).click();
  await expect(page.locator("output")).toHaveText("B");

  // Written before navigation: the failing document knows A, not the future B.
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy"))))
    .toEqual({ previous: null, next: aId });
  expect(site.requests.filter(r => r.path === "/" || r.path.startsWith("/lazy-"))).toEqual([
    { path: "/", status: 200 }, { path: "/" + a.lazy, status: 404 },
    { path: "/", status: 200 }, { path: "/" + b.lazy, status: 200 },
  ]);
});

test("a persistently missing esbuild chunk cannot reload the same tab twice", async ({ page, site }, info) => {
  const a = await build(info.outputPath("incomplete"), "A");
  await unlink(join(a.dir, a.lazy));
  site.serve(a);
  await page.goto(site.url);
  await clickAndWaitForReload(page);

  // The installer is already listening. Observe whether it starts another
  // navigation or lets the rejected import reach the app, without a sleep.
  const outcome = await page.evaluate(() => new Promise(resolve => {
    window.navigation.addEventListener("navigate", () => resolve("navigated"), { once: true });
    window.addEventListener("unhandledrejection", e => resolve(e.reason.name), { once: true });
    document.querySelector("button").click();
  }));
  expect(outcome).toBe("TypeError");
  expect(site.requests.filter(r => r.path === "/" || r.path.startsWith("/lazy-"))).toEqual([
    { path: "/", status: 200 }, { path: "/" + a.lazy, status: 404 },
    { path: "/", status: 200 }, { path: "/" + a.lazy, status: 404 },
  ]);
});
