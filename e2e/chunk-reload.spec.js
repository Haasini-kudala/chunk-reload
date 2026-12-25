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
