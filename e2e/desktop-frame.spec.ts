import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// The desktop frame (spec D8): the card uses the window's height, and "How we counted" opens in a
// panel beside the card rather than over it.
test.use({ viewport: { width: 1280, height: 800 } });

test("desktop: 'How we counted' opens beside the card", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the desktop frame needs a wide window");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  await page.getByRole("link", { name: "Try it with a sample year" }).click();
  await page.getByRole("button", { name: "Generate the sample Wrapped" }).click();
  await page.waitForURL(/#\/wrapped\//, { timeout: 30_000 });

  const card = page.locator(".ww-stage");
  await expect(card).toBeVisible();
  await page.keyboard.press("Space"); // hold the story on its first scene
  const cardBox = (await card.boundingBox())!;
  expect(cardBox.height).toBeGreaterThanOrEqual(800 - 2 * 16 - 1);

  const trigger = page.getByRole("button", { name: "How we counted" });
  await trigger.click();
  const panel = page.getByRole("region", { name: "How we counted" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: "Close How we counted" })).toBeFocused();
  await page.waitForTimeout(600); // the card finishes moving aside

  const after = (await card.boundingBox())!;
  const box = (await panel.boundingBox())!;
  const overlaps = box.x < after.x + after.width && after.x < box.x + box.width && box.y < after.y + after.height && after.y < box.y + box.height;
  expect(overlaps, `panel ${JSON.stringify(box)} overlaps card ${JSON.stringify(after)}`).toBe(false);
  expect(box.x).toBeGreaterThanOrEqual(after.x + after.width);
  expect(box.x + box.width).toBeLessThanOrEqual(1280);
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}-06-desktop-panel.png` });

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`)).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByRole("button", { name: "How we counted" })).toBeFocused();
  await expect(page).toHaveURL(/#\/wrapped\//); // Esc closed the panel, not the story

  expect(errors, errors.join("\n")).toEqual([]);
});
