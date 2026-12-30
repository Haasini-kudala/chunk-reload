import { expect, test } from "@playwright/test";
import { readFile, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { build } from "vite";
import { chunkReloadPlugin } from "chunk-reload/vite";

async function buildDeploy(dir, label) {
  await build({
    root: join(import.meta.dirname, "vite-app"),
    configFile: false,
    logLevel: "error",
    define: { DEPLOY_LABEL: JSON.stringify(label) },
    plugins: chunkReloadPlugin({ deployId: label }),
    build: { outDir: dir, manifest: true },
  });
  const manifest = JSON.parse(await readFile(join(dir, ".vite/manifest.json"), "utf8"));
  return { dir, id: label, lazy: manifest["lazy.js"].file, missing: manifest["missing.js"].file };
}

test("a stale Vite production chunk reloads into the new deploy only once", async ({ page }, info) => {
  const a = await buildDeploy(info.outputPath("a"), "deploy-A");
  const b = await buildDeploy(info.outputPath("b"), "deploy-B");
  expect(a.lazy).not.toBe(b.lazy);
  await unlink(join(b.dir, b.missing));

  // Serve real production files and switch the document root, not the responses.
  let dir = a.dir;
  const requests = [];
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    const name = path === "/" ? "index.html" : path.slice(1);
    let status = 404, body = "Not found";
    if (/^(index\.html|assets\/[\w.-]+\.js)$/.test(name)) {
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
    const meta = page.locator('meta[name="deploy-id"]');
    const body = page.locator("body");
    await page.addInitScript(() => {
      window.addEventListener("vite:preloadError", () => {
        sessionStorage.setItem("vite-preload-events", String(Number(sessionStorage.getItem("vite-preload-events") || 0) + 1));
      });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await expect(meta).toHaveAttribute("content", a.id);
    await expect(body).toHaveAttribute("data-ready", "true");
    dir = b.dir;
    await Promise.all([
      page.waitForEvent("framenavigated", frame => frame === page.mainFrame()),
      page.getByRole("button", { name: "Load", exact: true }).click(),
    ]);
    await expect(meta).toHaveAttribute("content", b.id);
    await expect(body).toHaveAttribute("data-ready", "true");
    expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
    expect(await page.evaluate(() => sessionStorage.getItem("vite-preload-events"))).toBe("1");
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy"))))
      .toEqual({ previous: null, next: a.id });

    await page.getByRole("button", { name: "Load", exact: true }).click();
    await expect(page.locator("output")).toHaveText(b.id);

    // Deploy B differs from the ID recorded at the first reload, so one fresh
    // reload is allowed. After that, a persistent miss on B stays in-app.
    await Promise.all([
      page.waitForEvent("framenavigated", frame => frame === page.mainFrame()),
      page.locator("#missing").click(),
    ]);
    await expect(meta).toHaveAttribute("content", b.id);
    await expect(body).toHaveAttribute("data-ready", "true");
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy"))))
      .toEqual({ previous: a.id, next: b.id });
    expect(await page.evaluate(() => sessionStorage.getItem("vite-preload-events"))).toBe("2");

    const outcome = await page.evaluate(() => new Promise(resolve => {
      window.navigation.addEventListener("navigate", () => resolve("navigated"), { once: true });
      const observer = new MutationObserver(() => {
        if (document.querySelector("output").textContent === "Chunk could not load") {
          observer.disconnect();
          resolve("rejected");
        }
      });
      observer.observe(document.querySelector("output"), { childList: true });
      document.querySelector("#missing").click();
    }));
    expect(outcome).toBe("rejected");
    expect(await page.evaluate(() => sessionStorage.getItem("vite-preload-events"))).toBe("3");
    expect(requests.filter(r => ["/", "/" + a.lazy, "/" + b.lazy, "/" + b.missing].includes(r.path))).toEqual([
      { path: "/", status: 200 }, { path: "/" + a.lazy, status: 404 },
      { path: "/", status: 200 }, { path: "/" + b.lazy, status: 200 },
      { path: "/" + b.missing, status: 404 },
      { path: "/", status: 200 }, { path: "/" + b.missing, status: 404 },
    ]);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
