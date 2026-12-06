import { expect, test } from "@playwright/test";

test("sample-year journey: setup → generate → story → hub → export", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Your work/ })).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}-01-landing.png`, fullPage: false });

  await page.getByRole("link", { name: "Try it with a sample year" }).click();
  await expect(page.getByRole("heading", { name: "Explore a sample year" })).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}-02-setup.png`, fullPage: true });
  await page.getByRole("button", { name: "Generate the sample Wrapped" }).click();

  await page.waitForURL(/#\/wrapped\//, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}-03-story-intro.png` });
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(900);
  }
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}-04-story-scene5.png` });
  await page.keyboard.press("Escape");

  await page.waitForURL(/#\/report\//);
  await expect(page.getByRole("link", { name: "Play my Wrapped" })).toBeVisible();
  await expect(page.locator(".item").first()).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}-05-hub.png`, fullPage: true });

  await page.getByRole("tab", { name: "Sources and definitions" }).click();
  await expect(page.getByRole("heading", { name: "How every number was counted" })).toBeVisible();

  await page.getByRole("link", { name: "Share highlights" }).click();
  await expect(page.getByRole("heading", { name: "Share your highlights" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Download \d+ scenes? as HTML/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/WorkWrapped-.*\.html/);

  expect(errors, errors.join("\n")).toEqual([]);
});
