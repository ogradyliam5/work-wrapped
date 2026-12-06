/**
 * Produce packages/export/dist/sample-wrapped.html: a portable, offline WorkWrapped file built
 * from @workwrapped/wrapped-ui's sample slides (fictional data), using the built template.
 *
 *   pnpm --filter @workwrapped/export build:template
 *   pnpm --filter @workwrapped/export build:sample
 */
import { fileURLToPath } from "node:url";
import type { WrappedSlide } from "@workwrapped/schema";
import { buildShareBundleFromSlides, exportPortableHtmlFile } from "../src/index";

async function loadSampleSlides(): Promise<WrappedSlide[]> {
  // The package entry imports CSS (fine under a bundler, not under plain Node), so fall back
  // to the fixture module, which is plain TypeScript.
  const candidates = ["@workwrapped/wrapped-ui", "../../wrapped-ui/src/fixtures/sample-slides.ts"];
  for (const spec of candidates) {
    try {
      const mod = (await import(/* @vite-ignore */ spec)) as { sampleSlides?: WrappedSlide[] };
      if (Array.isArray(mod.sampleSlides) && mod.sampleSlides.length) return mod.sampleSlides;
    } catch {
      // try the next candidate
    }
  }
  throw new Error("Couldn't load sampleSlides from @workwrapped/wrapped-ui.");
}

const slides = await loadSampleSlides();
const intro = slides.find((s) => s.scene === "intro");
const bundle = buildShareBundleFromSlides(
  {
    reportId: "sample",
    firstName: intro?.scene === "intro" ? intro.data.firstName : "Sample",
    periodLabel: intro?.scene === "intro" ? intro.data.periodLabel : "2026",
    slides,
  },
  // "Select all": exactly what a user gets by exporting every scene; non-shareable scenes drop out.
  slides.map((s) => s.id),
);
const out = fileURLToPath(new URL("../dist/sample-wrapped.html", import.meta.url));
await exportPortableHtmlFile(bundle, out);
console.log(`Wrote ${out} (${bundle.slides.length} scenes).`);
