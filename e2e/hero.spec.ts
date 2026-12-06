import { expect, test } from "@playwright/test";

test("landing hero bands rise and are visible", async ({ page }, info) => {
  await page.goto("/");
  await page.waitForTimeout(2200);
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}-00-hero.png` });
  const transforms = await page.locator(".hero-year rect").evaluateAll((els) => els.map((e) => getComputedStyle(e).transform));
  expect(transforms.length).toBe(12);
  for (const t of transforms) expect(t === "none" || t === "matrix(1, 0, 0, 1, 0, 0)").toBe(true);
});
