import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

// Playwright disables the back/forward cache by default. Allow Chromium to
// restore the old document, or to use its HTTP cache on a history navigation.
test.use({ launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] } });

function appDocument(deploy) {
  return `<!doctype html>
    <html lang="en"><meta charset="utf-8">
    <meta name="deploy-id" content="${deploy}">
    <title>History fixture</title>
    <button id="load">Load chunk</button>
    <button id="fail">Load missing chunk</button>
    <a href="/away">Navigate away</a>
    <output>Ready</output>
    <script type="module">
      import { installChunkReload } from "/library/index.js";
      installChunkReload({
        onBeforeReload() {
          const count = Number(sessionStorage.getItem("fixture:reloads") || "0");
          sessionStorage.setItem("fixture:reloads", String(count + 1));
        },
      });
      window.addEventListener("pageshow", (event) => {
        document.body.dataset.restored = event.persisted ? "bfcache" : "document";
      });
      const output = document.querySelector("output");
      const load = () => {
        sessionStorage.setItem("fixture:pending", "1");
        import("/chunk-${deploy}.js").then((chunk) => {
          sessionStorage.removeItem("fixture:pending");
          output.textContent = chunk.message;
        });
      };
      window.addEventListener("unhandledrejection", () => {
        output.textContent = "Chunk could not load";
      });
      document.querySelector("#load").addEventListener("click", load);
      document.querySelector("#fail").addEventListener("click", () => {
        import("/permanently-missing.js");
      });
      if (sessionStorage.getItem("fixture:pending")) load();
      document.body.dataset.ready = "true";
    </script></html>`;
}

test("a stale document restored by Back recovers once after deploy", async ({ page }) => {
  let deploy = "v1";
  const chunkRequests = [];
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === "/") {
      // History may restore the original document from either cache. A
      // normal reload revalidates the cached HTML against the new deploy.
      response.writeHead(200, {
        "Content-Type": "text/html",
        "Cache-Control": "public, max-age=3600",
      });
      response.end(appDocument(deploy));
    } else if (path === "/away") {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end("<!doctype html><title>Away</title><p>Other page</p>");
    } else if (["/library/index.js", "/library/install.js", "/library/detect.js", "/library/deploy.js"].includes(path)) {
      response.writeHead(200, { "Content-Type": "text/javascript" });
      response.end(await readFile(new URL(`../dist/${path.split("/").pop()}`, import.meta.url)));
    } else {
      if (path.endsWith(".js")) chunkRequests.push(path);
      if (path === `/chunk-${deploy}.js`) {
        response.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
        response.end(`export const message = "Loaded ${deploy}";`);
      } else {
        response.writeHead(404, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
        response.end("Not found");
      }
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const navigations = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations.push(frame.url());
  });
  try {
    await page.goto(origin);
    await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
    await expect(page.locator('meta[name="deploy-id"]')).toHaveAttribute("content", "v1");
    await page.getByRole("link", { name: "Navigate away" }).click();
    await expect(page).toHaveURL(`${origin}/away`);

    // Deploy B removes the old chunk while the user is away.
    deploy = "v2";
    await page.goBack();
    await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
    await expect(page.locator('meta[name="deploy-id"]')).toHaveAttribute("content", "v1");
    expect(await page.evaluate(() =>
      document.body.dataset.restored === "bfcache" ||
      performance.getEntriesByType("navigation")[0].type === "back_forward",
    )).toBe(true);
    expect(chunkRequests).toEqual([]);
    const beforeFailure = navigations.length;
    await page.getByRole("button", { name: "Load chunk", exact: true }).click();

    await expect(page.locator("output")).toHaveText("Loaded v2");
    await expect(page.locator('meta[name="deploy-id"]')).toHaveAttribute("content", "v2");
    expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
    expect(navigations.slice(beforeFailure)).toEqual([`${origin}/`]);
    expect(chunkRequests).toEqual(["/chunk-v1.js", "/chunk-v2.js"]);
    expect(await page.evaluate(() => sessionStorage.getItem("fixture:reloads"))).toBe("1");

    // Deploy v2 differs from the ID recorded at the first reload, so one fresh
    // reload is allowed. After that, a persistent miss on v2 stays in-app.
    await Promise.all([
      page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame()),
      page.getByRole("button", { name: "Load missing chunk" }).click(),
    ]);
    await expect(page.locator('meta[name="deploy-id"]')).toHaveAttribute("content", "v2");
    await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
    expect(await page.evaluate(() => sessionStorage.getItem("fixture:reloads"))).toBe("2");
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy")))).toEqual({
      previous: "v1",
      next: "v2",
    });

    const afterFreshReload = navigations.length;
    await page.getByRole("button", { name: "Load missing chunk" }).click();
    await expect(page.locator("output")).toHaveText("Chunk could not load");
    expect(navigations.slice(afterFreshReload)).toEqual([]);
    expect(chunkRequests).toEqual([
      "/chunk-v1.js",
      "/chunk-v2.js",
      "/permanently-missing.js",
      "/permanently-missing.js",
    ]);
    expect(await page.evaluate(() => sessionStorage.getItem("fixture:reloads"))).toBe("2");
  } finally {
    await page.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
