import { describe, expect, it } from "vitest";
import { Evidence, SCENE_ORDER, WrappedSlide } from "@workwrapped/schema";
import { sampleEvidence, sampleSlides } from "./sample-slides";
import { PALETTES, PALETTE_EXTRAS, contrastRatio } from "../palettes";

describe("sample fixture", () => {
  it("parses against the WrappedSlide contract", () => {
    const parsed = WrappedSlide.array().parse(sampleSlides);
    expect(parsed).toHaveLength(sampleSlides.length);
  });

  it("covers all 24 scenes, once each, in SCENE_ORDER", () => {
    expect(sampleSlides.map((s) => s.scene)).toEqual(SCENE_ORDER);
    expect(new Set(sampleSlides.map((s) => s.id)).size).toBe(sampleSlides.length);
  });

  it("uses every palette at least once", () => {
    const used = new Set(sampleSlides.map((s) => s.palette));
    expect([...used].sort()).toEqual(Object.keys(PALETTES).sort());
  });

  it("parses the evidence and every share option points at a real slide", () => {
    Evidence.array().parse(sampleEvidence);
    const ids = new Set(sampleSlides.map((s) => s.id));
    const share = sampleSlides.find((s) => s.scene === "share");
    if (share?.scene !== "share") throw new Error("no share slide");
    for (const o of share.data.options) expect(ids.has(o.slideId)).toBe(true);
  });

  it("includes uncertain moments and AI/user provenance so honesty UI is exercised", () => {
    const json = JSON.stringify(sampleSlides);
    expect(json).toContain('"confidence":"possible"');
    const provenance = new Set(sampleSlides.flatMap((s) => s.provenance));
    expect(provenance.has("included-ai")).toBe(true);
    expect(provenance.has("premium-ai")).toBe(true);
    expect(provenance.has("user")).toBe(true);
  });
});

describe("palettes meet WCAG AA", () => {
  for (const [id, p] of Object.entries(PALETTES)) {
    const x = PALETTE_EXTRAS[id as keyof typeof PALETTES];
    it(`${id}: body text and secondary text are at least 4.5:1, display type at least 3:1`, () => {
      expect(contrastRatio(p.fg, p.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.fg, x.bg2)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.muted, p.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.muted, x.bg2)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.accent, p.bg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(p.accent, x.bg2)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(x.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(x.onAccent2, p.accent2)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
