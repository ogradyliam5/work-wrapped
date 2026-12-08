/**
 * Records the README's animated capture: the sample year (fictional people at the fictional
 * Contoso) playing on a phone: eight scenes in about 13 seconds, looping.
 *
 *   pnpm --filter @workwrapped/export build:template
 *   VITE_WW_CLIENT_ID=00000000-0000-0000-0000-000000000001 pnpm --filter @workwrapped/web dev
 *     (in another terminal; any client id shows the sign-in buttons, nothing signs in)
 *   npx tsx scripts/readme-capture.ts [baseUrl]
 *
 * Needs ffmpeg on the PATH. Output: docs/images/story.gif (a palette-optimised loop, under 8 MB)
 * and docs/images/story.mp4.
 *
 * The sample story has 15 scenes, too many for a short loop, so the capture plays a selection of
 * them (CAPTURE, in story order) from a copy of the sample report kept in the capture's own
 * browser profile. Each scene plays its entrance and is held for a beat, as if someone tapped
 * through; the transitions between them are the player's own.
 */
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";

const BASE = process.argv[2] ?? process.env.SCREENSHOT_BASE_URL ?? "http://localhost:5173";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "images");

/** The scenes the capture plays, by kind, in story order. */
const CAPTURE = ["intro", "year-in-motion", "meeting-marathon", "circle", "top-projects", "standout-moments", "defining-achievement", "summary"];
/** How long each scene stays on screen, in ms; the last is held longer, so the loop ends on a finished card. */
const EACH_MS = 1600;
const LAST_MS = 2400;
/** Phone frame (CSS px) and the GIF's width (px). Playwright records video at the page's CSS size
 *  whatever the device scale factor: a larger recording size only pads each frame with grey, so the
 *  recording is the phone's own size and the GIF isn't scaled up. */
const PHONE = { width: 390, height: 844 };
const GIF_WIDTH = PHONE.width;
const GIF_FPS = 12;
const GIF_LIMIT = 8 * 1024 * 1024;

type Entry = [IDBValidKey, unknown];

async function sampleReport(page: Page): Promise<{ id: string; entries: Entry[] }> {
  await page.goto(`${BASE}/#/setup?source=demo`);
  await page.getByRole("button", { name: "Generate the sample Wrapped" }).click();
  await page.waitForURL(/#\/wrapped\//, { timeout: 60_000 });
  const id = /#\/wrapped\/([^?]+)/.exec(page.url())![1]!;
  const entries = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open("keyval-store");
      r.onsuccess = () => res(r.result);
    });
    return new Promise<Entry[]>((res) => {
      const tx = db.transaction("keyval");
      const s = tx.objectStore("keyval");
      const keys = s.getAllKeys();
      const vals = s.getAll();
      tx.oncomplete = () => res(keys.result.map((k, i) => [k, vals.result[i]] as Entry));
    });
  });
  return { id, entries };
}

/** The same report with only the captured scenes (they keep their own order and content). */
function selectScenes(entries: Entry[], id: string): Entry[] {
  return entries.map(([k, v]) => {
    if (k !== `ww:report:${id}`) return [k, v];
    const report = v as { slides: Array<{ scene: string }> };
    const picked = CAPTURE.map((kind) => report.slides.find((s) => s.scene === kind)).filter((s): s is { scene: string } => !!s);
    if (picked.length !== CAPTURE.length) throw new Error(`The sample story is missing a captured scene: ${CAPTURE.filter((kind) => !report.slides.some((s) => s.scene === kind)).join(", ")}`);
    return [k, { ...report, slides: picked }];
  });
}

function ffmpeg(args: string[]) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const scratch = await mkdtemp(join(tmpdir(), "ww-capture-"));
  const browser = await chromium.launch();
  try {
    const setup = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-GB", timezoneId: "Europe/Dublin" });
    const { id, entries } = await sampleReport(await setup.newPage());
    await setup.close();

    const phone = await browser.newContext({
      viewport: PHONE,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      reducedMotion: "no-preference",
      locale: "en-GB",
      timezoneId: "Europe/Dublin",
      recordVideo: { dir: scratch, size: PHONE },
    });
    const page = await phone.newPage();
    const recordingStarted = Date.now();
    await page.goto(`${BASE}/#/`);
    await page.evaluate(async (list) => {
      const db = await new Promise<IDBDatabase>((res) => {
        const r = indexedDB.open("keyval-store");
        r.onupgradeneeded = () => r.result.createObjectStore("keyval");
        r.onsuccess = () => res(r.result);
      });
      await new Promise<void>((res) => {
        const tx = db.transaction("keyval", "readwrite");
        for (const [k, v] of list) tx.objectStore("keyval").put(v, k);
        tx.oncomplete = () => res();
      });
    }, selectScenes(entries, id));
    // Load the player route and its fonts once, so the take below starts on a warm page.
    await page.goto(`${BASE}/?warm=1#/wrapped/${id}?scene=${CAPTURE.length - 1}`);
    await page.locator('.ww-stage__scene[data-ww-active="true"] .ww-scene').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1200);

    // The take: the first scene arrives, then each later one, a beat apart.
    await page.goto(`${BASE}/?take=1#/wrapped/${id}?scene=0`);
    await page.locator('.ww-stage__scene[data-ww-active="true"] .ww-scene').waitFor();
    const start = Date.now() - recordingStarted;
    await page.waitForTimeout(EACH_MS);
    for (let i = 1; i < CAPTURE.length; i++) {
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(i === CAPTURE.length - 1 ? LAST_MS : EACH_MS);
    }
    const length = Date.now() - recordingStarted - start;
    const video = page.video();
    await phone.close();
    const webm = await video!.path();

    const from = (start / 1000).toFixed(2);
    const span = (length / 1000).toFixed(2);
    const gif = join(OUT, "story.gif");
    const palette = join(scratch, "palette.png");
    const gifFilters = `fps=${GIF_FPS},scale=${GIF_WIDTH}:-2:flags=lanczos`;
    ffmpeg(["-ss", from, "-t", span, "-i", webm, "-vf", `${gifFilters},palettegen=max_colors=192:stats_mode=diff`, palette]);
    ffmpeg(["-ss", from, "-t", span, "-i", webm, "-i", palette, "-lavfi", `${gifFilters}[v];[v][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, "-loop", "0", gif]);
    ffmpeg(["-ss", from, "-t", span, "-i", webm, "-an", "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart", join(OUT, "story.mp4")]);

    const size = (await stat(gif)).size;
    console.log(`story.gif: ${(size / 1024 / 1024).toFixed(2)} MB, ${span} s; story.mp4: ${((await stat(join(OUT, "story.mp4"))).size / 1024 / 1024).toFixed(2)} MB`);
    if (size >= GIF_LIMIT) throw new Error("story.gif is 8 MB or more: lower GIF_WIDTH, GIF_FPS or the palette size");
  } finally {
    await browser.close();
    await rm(scratch, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
