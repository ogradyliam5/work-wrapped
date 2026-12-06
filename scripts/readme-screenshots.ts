/**
 * Captures the README screenshots from the real app in sample-year mode (fictional people at the
 * fictional Contoso; no tenant needed) and composes the story collage.
 *
 *   pnpm --filter @workwrapped/export build:template
 *   VITE_WW_CLIENT_ID=00000000-0000-0000-0000-000000000001 pnpm --filter @workwrapped/web dev
 *     (in another terminal; any client id shows the sign-in buttons, nothing signs in)
 *   npx tsx scripts/readme-screenshots.ts [baseUrl]
 *
 * Output: docs/images/*.png
 */
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";

const BASE = process.argv[2] ?? process.env.SCREENSHOT_BASE_URL ?? "http://localhost:5173";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "images");

/** Scenes for the collage, in story order (first match by scene kind). */
const COLLAGE = ["intro", "year-in-motion", "circle", "top-projects", "files", "summary"];
/** Scene shots kept in docs/images on their own (the rest only feed the collage). */
const KEEP = ["files"];

async function generateSample(page: Page): Promise<string> {
  await page.goto(`${BASE}/#/setup?source=demo`);
  await page.getByRole("button", { name: "Generate the sample Wrapped" }).click();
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
    const report = await new Promise<{ slides?: Array<{ scene: string }> }>((res) => {
      const q = db.transaction("keyval").objectStore("keyval").get(`ww:report:${id}`);
      q.onsuccess = () => res(q.result);
    });
    return (report.slides ?? []).map((s) => s.scene);
  }, reportId);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();

  // ---- Desktop: landing, setup, report hub, share ----
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.25, reducedMotion: "no-preference" });
  const d = await desktop.newPage();
  await d.goto(`${BASE}/#/`);
  await d.waitForTimeout(2200); // the year bands rise once
  await d.screenshot({ path: join(OUT, "landing.png") });

  // The real-data setup page (sign-in only happens when its button is pressed).
  await d.goto(`${BASE}/#/setup?source=graph`);
  await d.getByRole("heading", { name: "Set up your Wrapped" }).waitFor();
  await d.waitForTimeout(600);
  await d.screenshot({ path: join(OUT, "setup.png"), fullPage: false });

  const reportId = await generateSample(d);
  await d.waitForTimeout(1800);
  await d.screenshot({ path: join(OUT, "player-desktop.png") });

  await d.goto(`${BASE}/#/report/${reportId}`);
  await d.getByRole("link", { name: "Play my Wrapped" }).waitFor();
  await d.waitForTimeout(500);
  await d.screenshot({ path: join(OUT, "report-hub.png") });
  await d.getByRole("tab", { name: "Sources and definitions" }).click();
  await d.waitForTimeout(400);
  await d.screenshot({ path: join(OUT, "sources.png") });
  await d.goto(`${BASE}/#/export/${reportId}`);
  await d.waitForTimeout(800);
  await d.screenshot({ path: join(OUT, "share.png") });

  // ---- Mobile: one frame per collage scene, captured from the same report ----
  const state = await desktop.storageState();
  const idb = await d.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open("keyval-store");
      r.onsuccess = () => res(r.result);
    });
    return new Promise<Array<[IDBValidKey, unknown]>>((res) => {
      const tx = db.transaction("keyval");
      const s = tx.objectStore("keyval");
      const keys = s.getAllKeys();
      const vals = s.getAll();
      tx.oncomplete = () => res(keys.result.map((k, i) => [k, vals.result[i]]));
    });
  });
  const kinds = await sceneKinds(d, reportId);
  await desktop.close();

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: state });
  const m = await phone.newPage();
  await m.goto(`${BASE}/#/`);
  await m.evaluate(async (entries) => {
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open("keyval-store");
      r.onupgradeneeded = () => r.result.createObjectStore("keyval");
      r.onsuccess = () => res(r.result);
    });
    await new Promise<void>((res) => {
      const tx = db.transaction("keyval", "readwrite");
      for (const [k, v] of entries) tx.objectStore("keyval").put(v, k);
      tx.oncomplete = () => res();
    });
  }, idb);
  const frames: string[] = [];
  const scratch = await mkdtemp(join(tmpdir(), "ww-shots-"));
  for (const kind of COLLAGE) {
    const index = kinds.indexOf(kind);
    if (index < 0) {
      console.warn(`scene "${kind}" not in the sample story; skipped`);
      continue;
    }
    // A changed query string forces a real page load: the player only reads ?scene= when it mounts.
    await m.goto(`${BASE}/?shot=${kind}#/wrapped/${reportId}?scene=${index}`);
    await m.waitForTimeout(2600); // entrance animations settle well inside the scene's duration
    const file = join(scratch, `scene-${kind}.png`);
    await m.screenshot({ path: file });
    frames.push(file);
    if (KEEP.includes(kind)) await copyFile(file, join(OUT, `scene-${kind}.png`));
  }
  await phone.close();

  // ---- Collage of the phone frames ----
  const imgs = await Promise.all(frames.map(async (f) => `data:image/png;base64,${(await readFile(f)).toString("base64")}`));
  const W = 2400;
  const H = 1100;
  const gap = 32;
  // Fit every phone across the canvas: a 390x844 frame (plus its 10px border) at height h is ~0.462h wide.
  const h = Math.min(980, Math.floor((W - 120 - gap * (imgs.length - 1)) / imgs.length / (390 / 844)) - 20);
  const collage = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await collage.setContent(`<!doctype html><html><body style="margin:0;background:#2A27D6;display:flex;gap:${gap}px;align-items:center;justify-content:center;height:100vh;overflow:hidden">
    ${imgs.map((src, i) => `<img src="${src}" style="height:${i % 2 ? h - 50 : h}px;border-radius:40px;box-shadow:0 30px 80px rgba(10,6,60,.45);border:10px solid #1A1233">`).join("")}
  </body></html>`);
  await collage.waitForTimeout(300);
  await collage.screenshot({ path: join(OUT, "story-collage.png") });
  await writeFile(join(OUT, "README.txt"), "Generated by scripts/readme-screenshots.ts from the sample year (fictional people at the fictional Contoso).\n");
  await browser.close();
  console.log(`Saved ${KEEP.length + 7} images to ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
