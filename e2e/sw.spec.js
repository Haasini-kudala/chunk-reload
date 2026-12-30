import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

const html = await readFile(new URL("./sw-app/index.html", import.meta.url), "utf8");
const worker = await readFile(new URL("./sw-app/worker.js", import.meta.url), "utf8");
const packageDir = new URL(".", import.meta.resolve("chunk-reload/sw"));

test("a Service Worker recovers from chunk failures once per deploy", async ({ page }) => {
  let deploy = "v1";
  let documentAvailable = true;
  const skipWaitingMessages = [];
  let allowActivation;
  const activationAllowed = new Promise(resolve => { allowActivation = resolve; });
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    let status = 200, body, type = "text/javascript";
    if (pathname === "/") {
      type = "text/html";
      status = documentAvailable ? 200 : 503;
      body = documentAvailable ? html.replace("__DEPLOY_ID__", deploy) : "Unavailable";
    } else if (pathname === "/worker.js") {
      body = worker.replace("__DEPLOY_ID__", deploy);
    } else if (pathname === `/chunk-${deploy}.js`) {
      body = `export default ${JSON.stringify(deploy)};`;
    } else if (pathname === "/skip-waiting" && req.method === "POST") {
      let message = "";
      for await (const chunk of req) message += chunk;
      skipWaitingMessages.push(message);
      await activationAllowed;
      status = 204;
    } else if (/^\/chunk-reload\/(sw|detect|install)\.js$/.test(pathname)) {
      body = await readFile(new URL(pathname.split("/").pop(), packageDir));
    } else {
      status = 404;
      type = "text/plain";
      body = "Not found";
    }
    res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }).end(body);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  try {
    await page.addInitScript(() => {
      const update = ServiceWorkerRegistration.prototype.update;
      ServiceWorkerRegistration.prototype.update = function () {
        const calls = Number(sessionStorage.getItem("fixture:update-calls") ?? 0);
        sessionStorage.setItem("fixture:update-calls", String(calls + 1));
        return update.call(this);
      };
    });
    await page.goto(url);
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/worker.js", { updateViaCache: "none" });
    });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);

    // Open v1 from its real cached HTML while the document endpoint is unavailable.
    documentAvailable = false;
    const cached = await page.goto(url);
    const meta = page.locator('meta[name="deploy-id"]');
    expect(cached.fromServiceWorker()).toBe(true);
    expect(cached.status()).toBe(200);
    await expect(meta).toHaveAttribute("content", "v1");
    await expect(page.locator("body")).toHaveAttribute("data-ready", "true");

    documentAvailable = true;
    deploy = "v2";
    // Bring v2 to the waiting state while the v1 page is still open. The
    // installer should check for updates again and message this waiting worker.
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting);
    await page.evaluate(() => sessionStorage.setItem("fixture:update-calls", "0"));

    let navigations = 0;
    page.on("framenavigated", frame => {
      if (frame === page.mainFrame()) navigations++;
    });
    const [oldChunk] = await Promise.all([
      page.waitForResponse(response => response.url() === `${url}/chunk-v1.js`),
      page.waitForEvent("framenavigated", frame => frame === page.mainFrame()),
      page.getByRole("button", { name: "Load chunk", exact: true }).click(),
    ]);
    expect(oldChunk.status()).toBe(404);
    await expect(meta).toHaveAttribute("content", "v2");
    await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
    expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
    expect(await page.evaluate(() => sessionStorage.getItem("fixture:update-calls"))).toBe("1");
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy"))))
      .toEqual({ previous: null, next: "v1" });
    await expect.poll(() => skipWaitingMessages).toEqual(["v2"]);

    // The library sends the message without waiting for activation. Let the
    // recovery reload finish before the fixture allows v2 to claim this page.
    await page.evaluate(() => {
      window.fixtureControllerChanged = new Promise(resolve => {
        navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
      });
    });
    allowActivation();
    await page.evaluate(() => window.fixtureControllerChanged);

    documentAvailable = false;
    const cachedV2 = await page.evaluate(async () => (await fetch("/")).text());
    expect(cachedV2).toContain('<meta name="deploy-id" content="v2">');
    const [newChunk] = await Promise.all([
      page.waitForResponse(response => response.url() === `${url}/chunk-v2.js`),
      page.getByRole("button", { name: "Load chunk", exact: true }).click(),
    ]);
    expect(newChunk.fromServiceWorker()).toBe(true);
    expect(newChunk.status()).toBe(200);
    await expect(page.locator("output")).toHaveText("v2");

    // The v1 failure used v1's guard. A miss on v2 gets its own recovery
    // attempt, even when the active worker and the document stay on v2.
    const [firstMiss] = await Promise.all([
      page.waitForResponse(response => response.url() === `${url}/missing.js`),
      page.waitForEvent("framenavigated", frame => frame === page.mainFrame()),
      page.locator("#missing").click(),
    ]);
    expect(firstMiss.status()).toBe(404);
    await expect(meta).toHaveAttribute("content", "v2");
    await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
    expect(await page.evaluate(() => sessionStorage.getItem("fixture:update-calls"))).toBe("2");
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy"))))
      .toEqual({ previous: "v1", next: "v2" });
    expect(skipWaitingMessages).toEqual(["v2"]);

    const [missingChunk, outcome] = await Promise.all([
      page.waitForResponse(response => response.url() === `${url}/missing.js`),
      page.evaluate(() => new Promise(resolve => {
        window.navigation.addEventListener("navigate", () => resolve("navigated"), { once: true });
        window.addEventListener("unhandledrejection", event => resolve(event.reason.message), { once: true });
        document.querySelector("#missing").click();
      })),
    ]);
    expect(missingChunk.status()).toBe(404);
    expect(outcome).toContain("Failed to fetch dynamically imported module");
    expect(await page.evaluate(() => sessionStorage.getItem("fixture:update-calls"))).toBe("2");
    expect(navigations).toBe(2);
  } finally {
    allowActivation();
    await new Promise(resolve => server.close(resolve));
  }
});
