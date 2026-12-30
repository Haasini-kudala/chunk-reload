import { expect, test } from "@playwright/test";

for (const persistent of [false, true]) {
  const outcome = persistent ? "shows the boundary fallback" : "renders the lazy component";
  test(`React retries a missing chunk once and ${outcome}`, async ({ page }) => {
    let navigations = 0;
    const chunkLoads = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
    });

    await page.route("**/react/assets/lazy-*.js", (route) => {
      chunkLoads.push(navigations);
      if (navigations === 1 || persistent) {
        return route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
      }
      return route.continue();
    });

    await page.goto("/react/", { waitUntil: "commit" });
    await expect(page.locator("output")).toHaveText(
      persistent ? "Chunk could not load" : "Loaded the lazy component",
    );
    expect(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type)).toBe("reload");
    expect(navigations).toBe(2);
    expect(chunkLoads).toEqual([1, 2]);
  });
}
