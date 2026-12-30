import { expect, test } from "@playwright/test";

const scenarios = [
  { name: "recovers from a missing chunk", status: 404 },
  { name: "recovers from an HTML fallback for a JS chunk", status: 200 },
  { name: "does not reload again when the chunk stays missing", status: 404, persistent: true },
];

for (const { name, status, persistent } of scenarios) {
  test(name, async ({ page }) => {
    let navigations = 0;
    const chunkLoads = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
    });

    await page.route("**/assets/lazy-*.js", (route) => {
      chunkLoads.push(navigations);
      if (navigations === 1 || persistent) {
        return route.fulfill(status === 200
          ? { status, contentType: "text/html", body: "<!doctype html><title>Fallback</title>" }
          : { status, contentType: "text/plain", body: "Not found" });
      }
      return route.continue();
    });

    await page.goto("/", { waitUntil: "commit" });
    // For a persistent failure the rejected import must reach the app on the
    // second document. Merely waiting for two requests could pass mid-loop.
    await expect(page.locator("output")).toHaveText(
      persistent ? "Chunk could not load" : "Loaded the lazy chunk",
    );
    expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
    expect(navigations).toBe(2);
    expect(chunkLoads).toEqual([1, 2]);
  });
}

async function injectDeployMeta(page, deployIdForServe) {
  let htmlServes = 0;
  await page.route("**/", async (route) => {
    const request = route.request();
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) {
      return route.continue();
    }
    htmlServes += 1;
    const response = await route.fetch();
    const body = (await response.text()).replace(
      '<meta charset="utf-8">',
      `<meta charset="utf-8">\n  <meta name="deploy-id" content="${deployIdForServe(htmlServes)}">`,
    );
    return route.fulfill({
      status: response.status(),
      headers: { ...response.headers(), "content-type": "text/html" },
      body,
    });
  });
}

test("a new deploy ID allows one fresh reload across deploy-1 -> deploy-2 -> deploy-3", async ({ page }) => {
  let navigations = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
  });

  await injectDeployMeta(page, (serve) =>
    serve === 1 ? "deploy-1" : serve === 2 ? "deploy-2" : "deploy-3",
  );

  await page.route("**/assets/lazy-*.js", (route) => {
    if (navigations === 1) {
      return route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
    }
    return route.continue();
  });

  // Second failure after deploy-2 succeeds: a separate missing module.
  await page.route("**/assets/second-fail.js", (route) =>
    route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" }),
  );

  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("output")).toHaveText("Loaded the lazy chunk");
  await expect(page.locator('meta[name="deploy-id"]')).toHaveAttribute("content", "deploy-2");
  expect(navigations).toBe(2);
  expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
  expect(await page.evaluate(() => sessionStorage.getItem("chunk-reload:once"))).toBe("1");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy")))).toEqual({
    previous: null,
    next: "deploy-1",
  });
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:seen")))).toEqual([
    "deploy-1",
  ]);

  // Leave the rejection unhandled so the global listener can see it.
  await Promise.all([
    page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame()),
    page.evaluate(() => {
      void import("/assets/second-fail.js");
    }),
  ]);
  await expect(page.locator("output")).toHaveText("Loaded the lazy chunk");
  await expect(page.locator('meta[name="deploy-id"]')).toHaveAttribute("content", "deploy-3");
  expect(navigations).toBe(3);
  expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy")))).toEqual({
    previous: "deploy-1",
    next: "deploy-2",
  });
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:seen")))).toEqual([
    "deploy-1",
    "deploy-2",
  ]);
});

test("unchanged deploy ID on a persistent failure does not reload a second time", async ({ page }) => {
  let navigations = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
  });

  await injectDeployMeta(page, () => "deploy-1");

  await page.route("**/assets/lazy-*.js", (route) =>
    route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" }),
  );

  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("output")).toHaveText("Chunk could not load");
  await expect(page.locator('meta[name="deploy-id"]')).toHaveAttribute("content", "deploy-1");
  expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
  expect(navigations).toBe(2);
  expect(await page.evaluate(() => sessionStorage.getItem("chunk-reload:once"))).toBe("1");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy")))).toEqual({
    previous: null,
    next: "deploy-1",
  });
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:seen")))).toEqual([
    "deploy-1",
  ]);
});

test("v1 -> v2 -> v1 ping-pong reloads twice then reaches the app without another navigation", async ({ page }) => {
  let navigations = 0;
  const deploySequence = ["v1", "v2", "v1"];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
  });

  await injectDeployMeta(page, (serve) => deploySequence[Math.min(serve - 1, deploySequence.length - 1)]);

  // Every document fails its lazy chunk so each reload lands on the next ID.
  await page.route("**/assets/lazy-*.js", (route) =>
    route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" }),
  );
  await page.route("**/assets/second-fail.js", (route) =>
    route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" }),
  );

  await page.goto("/", { waitUntil: "commit" });
  // First failure (v1) reloads to v2; second failure (v2) reloads to v1; third
  // failure stays on v1 because that ID was already reloaded for.
  await expect(page.locator("output")).toHaveText("Chunk could not load");
  await expect(page.locator('meta[name="deploy-id"]')).toHaveAttribute("content", "v1");
  expect(navigations).toBe(3);
  expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
  expect(await page.evaluate(() => sessionStorage.getItem("chunk-reload:once"))).toBe("1");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:seen")))).toEqual([
    "v1",
    "v2",
  ]);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chunk-reload:deploy")))).toEqual({
    previous: "v1",
    next: "v2",
  });

  // A further chunk failure on the already-seen ID must not navigate again.
  const afterPingPong = navigations;
  const outcome = await page.evaluate(
    () =>
      new Promise((resolve) => {
        window.navigation.addEventListener("navigate", () => resolve("navigated"), { once: true });
        window.addEventListener("unhandledrejection", () => resolve("rejected"), { once: true });
        void import("/assets/second-fail.js");
      }),
  );
  expect(outcome).toBe("rejected");
  expect(navigations).toBe(afterPingPong);
});


