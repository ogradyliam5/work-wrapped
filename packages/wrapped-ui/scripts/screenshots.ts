/**
 * Screenshot every scene for visual QA.
 *
 *   npx tsx packages/wrapped-ui/scripts/screenshots.ts            (from the repo root)
 *
 * Options (env):
 *   WW_URL=http://127.0.0.1:5174   use an already-running dev server instead of starting one
 *   WW_ONLY=circle,summary         only these scene kinds
 *   WW_PALETTE=lime                render every scene in one palette (writes to screenshots/palette-<id>/)
 *   WW_DESKTOP=0                   skip desktop shots (WW_DESKTOP=all shoots every scene at 1440x900)
 *   WW_MOBILE=390x844,375x667      mobile viewport(s) to shoot (default 390x844)
 *   WW_SETTLE=4800                 ms to wait for entrance animations
 *   WW_REAL=analytics              shoot real planner output (out/demo/slides.analytics.json) into screenshots/real-analytics/
 *
 * Writes PNGs to packages/wrapped-ui/screenshots/ and prints any element that overflows
 * the stage or spills out of the scene's content box.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";
import { WrappedSlide } from "@workwrapped/schema";
import { sampleSlides as fixtureSlides } from "../src/fixtures/sample-slides";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, "..");
const repo = join(pkg, "..", "..");
/** WW_REAL=analytics shoots real planner output (out/demo/slides.analytics.json) instead of the fixture. */
const real = process.env.WW_REAL;
const realFile = real ? join(repo, "out", "demo", `slides.${real}.json`) : "";
const sampleSlides: WrappedSlide[] = real && existsSync(realFile) ? WrappedSlide.array().parse(JSON.parse(readFileSync(realFile, "utf8"))) : fixtureSlides;
const outRoot = join(pkg, "screenshots", real ? `real-${real}` : "");
const only = process.env.WW_ONLY?.split(",").filter(Boolean);
const palette = process.env.WW_PALETTE;
const settle = Number(process.env.WW_SETTLE ?? 4800);
const port = 5199;

async function waitFor(url: string, ms = 30000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Dev server did not start at ${url}`);
}

async function overflowReport(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const issues: string[] = [];
    const stage = document.querySelector(".ww-stage") as HTMLElement | null;
    const scene = document.querySelector('.ww-stage__scene[data-ww-active="true"] .ww-scene') as HTMLElement | null;
    const body = scene?.querySelector(".ww-scene__body") as HTMLElement | null;
    if (!stage || !scene || !body) return ["no active scene"];
    const sr = stage.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const cs = getComputedStyle(body);
    const inner = { top: br.top + parseFloat(cs.paddingTop), bottom: br.bottom - parseFloat(cs.paddingBottom), left: br.left + parseFloat(cs.paddingLeft), right: br.right - parseFloat(cs.paddingRight) };
    const describe = (el: Element) => `${el.tagName.toLowerCase()}.${(el.getAttribute("class") ?? "").split(" ")[0]} "${(el.textContent ?? "").trim().slice(0, 40)}"`;
    for (const el of Array.from(body.querySelectorAll("*"))) {
      if (el.closest("[data-ww-deco], .ww-sr, svg, .ww-define__rays, .ww-ahead__road, .ww-define__pulse, .ww-twist__burstwrap")) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > sr.right + 1 || r.left < sr.left - 1 || r.bottom > sr.bottom + 1 || r.top < sr.top - 1) issues.push(`outside stage: ${describe(el)}`);
      else if (r.bottom > inner.bottom + 2 && el.children.length === 0) issues.push(`below content box by ${Math.round(r.bottom - inner.bottom)}px: ${describe(el)}`);
      else if ((r.right > inner.right + 2 || r.left < inner.left - 2) && el.children.length === 0) issues.push(`beyond side padding: ${describe(el)}`);
      const he = el as HTMLElement;
      const style = getComputedStyle(he);
      if (style.overflow !== "visible" && he.scrollWidth > he.clientWidth + 2 && !he.classList.contains("ww-kinetic__mask") && style.textOverflow !== "ellipsis") issues.push(`clipped text (x): ${describe(el)}`);
    }
    return issues;
  });
}

async function main() {
  let server: ChildProcess | undefined;
  let base = process.env.WW_URL;
  if (!base) {
    base = `http://127.0.0.1:${port}`;
    server = spawn("npx", ["vite", "--config", "packages/wrapped-ui/vite.config.ts", "--port", String(port), "--strictPort", "--bypass-lock"], { cwd: repo, shell: true, stdio: "ignore" });
    await waitFor(base);
  }
  const browser = await chromium.launch();
  const allIssues: string[] = [];
  try {
    const shoot = async (dir: string, width: number, height: number, slides: typeof sampleSlides, extra = "") => {
      mkdirSync(join(outRoot, dir), { recursive: true });
      const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: width < 600 ? 2 : 1, hasTouch: width < 600, isMobile: width < 600 });
      const page = await ctx.newPage();
      // tsx keeps function names via an __name helper; give evaluated code a no-op version.
      await page.addInitScript("window.__name = (f) => f");
      page.on("pageerror", (e) => allIssues.push(`[${dir}] page error: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() === "error") allIssues.push(`[${dir}] console: ${m.text()}`);
      });
      for (const s of slides) {
        const i = sampleSlides.indexOf(s);
        const q = new URLSearchParams({ slide: String(i), autoplay: "0", log: "0" });
        if (real) q.set("real", real);
        if (palette) q.set("palette", palette);
        await page.goto(`${base}/?${q}${extra}`);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(settle);
        const file = join(outRoot, dir, `${String(i + 1).padStart(2, "0")}-${s.scene}.png`);
        await page.screenshot({ path: file });
        const issues = await overflowReport(page);
        for (const msg of issues) allIssues.push(`[${dir}] ${s.scene}: ${msg}`);
        console.log(`shot ${dir}/${String(i + 1).padStart(2, "0")}-${s.scene}.png${issues.length ? `  (${issues.length} layout issues)` : ""}`);
      }
      await ctx.close();
    };

    /** Interactive states: panels open, selections changed, reduced motion, embedded. */
    const shootStates = async () => {
      mkdirSync(join(outRoot, "states"), { recursive: true });
      const idx = (scene: string) => sampleSlides.findIndex((s) => s.scene === scene);
      const states: { name: string; q: string; size?: [number, number]; settle?: number; act?: (p: Page) => Promise<void> }[] = [
        { name: "footnote-open", q: `slide=${idx("meeting-marathon")}`, act: (p) => p.getByRole("button", { name: "How we counted" }).click() },
        { name: "evidence-sheet", q: `slide=${idx("standout-moments")}`, act: (p) => p.getByRole("button", { name: /See the evidence/ }).click() },
        { name: "choose-defining-moment", q: `slide=${idx("defining-achievement")}`, act: (p) => p.getByRole("button", { name: "Choose a different one" }).click() },
        { name: "share-edited", q: `slide=${idx("share")}`, act: (p) => p.getByText("Your rhythm").click() },
        { name: "reduced-motion-at-load", q: `slide=${idx("year-in-motion")}&reduced=1`, settle: 400 },
        { name: "embedded-1280x800", q: `slide=${idx("circle")}&embedded=1`, size: [1280, 800] },
      ];
      for (const s of states) {
        const [w, h] = s.size ?? [390, 844];
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: w < 600 ? 2 : 1 });
        const page = await ctx.newPage();
        page.on("pageerror", (e) => allIssues.push(`[states] page error: ${e.message}`));
        await page.goto(`${base}/?${s.q}&autoplay=0&log=0${real ? `&real=${real}` : ""}`);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(s.settle ?? settle);
        if (s.act) {
          await s.act(page);
          await page.waitForTimeout(700);
        }
        await page.screenshot({ path: join(outRoot, "states", `${s.name}.png`) });
        console.log(`shot states/${s.name}.png`);
        await ctx.close();
      }
    };

    const picked = sampleSlides.filter((s) => !only || only.includes(s.scene));
    const sizes = (process.env.WW_MOBILE ?? "390x844").split(",").map((v) => v.split("x").map(Number) as [number, number]);
    for (const [w, h] of sizes) {
      const mobileDir = palette ? `palette-${palette}` : `mobile-${w}x${h}`;
      await shoot(mobileDir, w, h, picked);
    }
    if (!palette && process.env.WW_STATES !== "0") await shootStates();
    if (!palette && process.env.WW_DESKTOP !== "0") {
      const desktopScenes = ["intro", "year-in-motion", "circle", "biggest-project", "milestones-timeline", "defining-achievement", "summary", "share"];
      await shoot("desktop-1440x900", 1440, 900, process.env.WW_DESKTOP === "all" ? picked : picked.filter((s) => desktopScenes.includes(s.scene)));
    }
  } finally {
    await browser.close();
    if (server?.pid) {
      if (process.platform === "win32") spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
      else server.kill();
    }
  }
  if (allIssues.length) {
    console.log(`\n${allIssues.length} layout issues:`);
    for (const i of allIssues) console.log(`  ${i}`);
  } else console.log("\nNo layout issues detected.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
