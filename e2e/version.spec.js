import { expect, test } from "@playwright/test";

test("polls version.json, shows one update banner per deploy, and stops cleanly", async ({ page }) => {
  let version = "deploy-1";
  await page.route("**/version.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ deployId: version }),
    }),
  );

  await page.goto("/?version=1");
  const banner = page.locator("[data-update-banner]");

  // First poll establishes the baseline; later polls with the same deploy do not update.
  await expect.poll(() => page.evaluate(() => window.__versionTest.fetches())).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => window.__versionTest.updates)).toEqual([]);
  await expect(banner).toBeHidden();

  version = "deploy-2";
  await expect(banner).toBeVisible();
  await expect(banner).toHaveText("Update deploy-1 to deploy-2");
  expect(await page.evaluate(() => window.__versionTest.updates)).toEqual([
    { current: "deploy-1", latest: "deploy-2" },
  ]);

  // Several more polls returning the same new deploy must not notify again.
  const fetchesAtBanner = await page.evaluate(() => window.__versionTest.fetches());
  await expect.poll(() => page.evaluate(() => window.__versionTest.fetches())).toBeGreaterThanOrEqual(
    fetchesAtBanner + 3,
  );
  expect(await page.evaluate(() => window.__versionTest.updates)).toEqual([
    { current: "deploy-1", latest: "deploy-2" },
  ]);

  expect(await page.evaluate(() => window.__versionTest.activeIntervals())).toBe(1);
  const stopped = await page.evaluate(() => {
    const before = window.__versionTest.fetches();
    window.__versionTest.stop();
    window.__versionTest.stop();
    document.dispatchEvent(new Event("visibilitychange"));
    return {
      before,
      after: window.__versionTest.fetches(),
      activeIntervals: window.__versionTest.activeIntervals(),
    };
  });
  expect(stopped.activeIntervals).toBe(0);
  expect(stopped.after).toBe(stopped.before);
});
