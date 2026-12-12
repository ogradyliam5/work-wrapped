/**
 * Captures the README screenshots from the real app in sample-year mode (fictional people at the
 * fictional Contoso; no tenant needed). The animated capture of the story is scripts/readme-capture.ts.
 *
 *   pnpm --filter @workwrapped/export build:template
 *   VITE_WW_CLIENT_ID=00000000-0000-0000-0000-000000000001 pnpm --filter @workwrapped/web dev
 *     (in another terminal; any client id shows the sign-in buttons, nothing signs in)
 *   npx tsx scripts/readme-screenshots.ts [baseUrl]
 *
 * Output: docs/images/landing.png, setup.png, player-desktop.png, report-hub.png, sources.png, share.png, share-card.png
 */
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";

const BASE =
  process.argv[2] ?? process.env.SCREENSHOT_BASE_URL ?? "http://localhost:5173";
const OUT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "docs",
  "images",
);

/** The desktop player is shown with "How we counted" open beside this scene. */
const PLAYER_SCENE = "circle";
/** The named custom period shown on the setup page. */
const CUSTOM_PERIOD = {
  from: "2026-02-01",
  to: "2026-11-30",
  name: "Atlas launch",
};

async function generateSample(page: Page): Promise<string> {
  // A fresh page load: the setup page would otherwise keep the custom period chosen above.
  await page.goto(`${BASE}/?shot=sample#/setup?source=demo`);
  await page
    .getByRole("button", { name: "Generate the sample Wrapped" })
    .click();
  await page.waitForURL(/#\/wrapped\//, { timeout: 60_000 });
  return /#\/wrapped\/([^?]+)/.exec(page.url())![1]!;
}

async function sceneKinds(page: Page, reportId: string): Promise<string[]> {
  return page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open("keyval-store");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const report = await new Promise<{ slides?: Array<{ scene: string }> }>(
      (res) => {
        const q = db
          .transaction("keyval")
          .objectStore("keyval")
          .get(`ww:report:${id}`);
        q.onsuccess = () => res(q.result);
      },
    );
    return (report.slides ?? []).map((s) => s.scene);
  }, reportId);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1.25,
    reducedMotion: "no-preference",
    locale: "en-GB",
    timezoneId: "Europe/Dublin",
  });
  const d = await desktop.newPage();

  await d.goto(`${BASE}/#/`);
  await d.waitForTimeout(2200); // the year bands rise once
  await d.screenshot({ path: join(OUT, "landing.png") });

  // The real-data setup page with a named custom period (sign-in only happens when its button is pressed).
  await d.goto(`${BASE}/#/setup?source=graph`);
  await d.getByRole("heading", { name: "Set up your Wrapped" }).waitFor();
  await d.getByRole("radio", { name: "Custom dates" }).check();
  // The date fields by type: "From" as a label also matches other text on the page.
  const dates = d.locator('input[type="date"]');
  await dates.nth(0).fill(CUSTOM_PERIOD.from);
  await dates.nth(1).fill(CUSTOM_PERIOD.to);
  const name = d.getByLabel("Name it (optional)");
  await name.fill(CUSTOM_PERIOD.name);
  await name.blur();
  await d.getByText(`${CUSTOM_PERIOD.name}:`).waitFor();
  await d.mouse.move(0, 0);
  await d.waitForTimeout(400);
  await d.screenshot({ path: join(OUT, "setup.png") });

  // The desktop player, with "How we counted" open in the panel beside the card.
  const reportId = await generateSample(d);
  const scene = (await sceneKinds(d, reportId)).indexOf(PLAYER_SCENE);
  if (scene < 0)
    throw new Error(`The sample story has no ${PLAYER_SCENE} scene`);
  // A changed query string forces a real page load: the player only reads ?scene= when it mounts.
  await d.goto(`${BASE}/?shot=player#/wrapped/${reportId}?scene=${scene}`);
  await d.waitForTimeout(2600); // the scene's entrance settles
  await d.getByRole("button", { name: "How we counted" }).click();
  await d.getByRole("region", { name: "How we counted" }).waitFor();
  await d.mouse.move(0, 0);
  await d.waitForTimeout(800); // the card finishes moving aside
  await d.screenshot({ path: join(OUT, "player-desktop.png") });

  await d.goto(`${BASE}/#/report/${reportId}`);
  await d.getByRole("link", { name: "Play my Wrapped" }).waitFor();
  await d.waitForTimeout(500);
  await d.screenshot({ path: join(OUT, "report-hub.png") });
  await d.getByRole("tab", { name: "Sources and definitions" }).click();
  await d.waitForTimeout(400);
  await d.screenshot({ path: join(OUT, "sources.png") });
  await d.goto(`${BASE}/#/export/${reportId}`);
  await d.getByRole("heading", { name: "Post them" }).waitFor();
  // A fuller post: three more scenes on top of the defaults, so the picture and caption show four highlights.
  for (const scene of ["year in motion", "meeting marathon", "circle"]) {
    await d
      .locator("label.source", {
        has: d.locator("small", { hasText: new RegExp(`^${scene}$`) }),
      })
      .getByRole("switch")
      .check({ force: true });
  }
  await d.evaluate(() => window.scrollTo(0, 0));
  await d.mouse.move(0, 0);
  await d.waitForTimeout(600);
  await d.screenshot({ path: join(OUT, "share.png") });

  // The picture made for a post, at its real size (1080 x 1080).
  const cardSrc = await d
    .getByAltText(/Preview of the picture/)
    .getAttribute("src");
  if (!cardSrc) throw new Error("The share page has no picture preview");
  const card = await browser.newPage({
    viewport: { width: 1080, height: 1080 },
  });
  await card.setContent(
    `<body style="margin:0"><img src="${cardSrc}" width="1080" height="1080" style="display:block"></body>`,
  );
  await card.waitForTimeout(300);
  await card.screenshot({ path: join(OUT, "share-card.png") });
  await card.close();

  await browser.close();
  console.log(`Saved 7 images to ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
