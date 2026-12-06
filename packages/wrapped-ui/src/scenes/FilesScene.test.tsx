// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import type { SlideOf } from "@workwrapped/schema";
import { SceneRenderer } from "../SceneRenderer";
import { sampleSlides } from "../fixtures/sample-slides";

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
});
afterEach(cleanup);

const fixture = sampleSlides.find((s) => s.scene === "files") as SlideOf<"files">;
const withData = (data: Partial<SlideOf<"files">["data"]>, headline = fixture.headline): SlideOf<"files"> => ({ ...fixture, headline, data: { ...fixture.data, ...data } });

describe("FilesScene", () => {
  it("shows the lower bound with a +, reads the headline once, and describes the tiles by type", () => {
    const { container } = render(<SceneRenderer slide={fixture} active reducedMotion />);
    const live = [...container.querySelectorAll(".ww-counter__live")].map((el) => el.textContent);
    expect(live).toContain("2,604+");
    const h2 = container.querySelector("h2")!;
    expect(h2.querySelector(".ww-sr")?.textContent).toBe(fixture.headline);
    const graphic = container.querySelector('.ww-files__grid[role="img"]')!;
    expect(graphic.getAttribute("aria-label")).toBe("2,604+ files by type: Word 1,092+, Excel 718+, PowerPoint 391+, Other types 403+");
    // 48 tiles at most, allocated exactly; each type keeps at least one tile.
    expect(container.querySelectorAll(".ww-files__tile")).toHaveLength(48);
    expect(container.textContent).toContain("Each tile is about 54 files");
    for (const f of fixture.data.facts) expect(container.textContent).toContain(f);
  });

  it("only animates the tiles when motion is allowed", () => {
    const reduced = render(<SceneRenderer slide={fixture} active reducedMotion />);
    expect(reduced.container.querySelector(".ww-files__grid--anim")).toBeNull();
    expect(reduced.container.querySelector<HTMLElement>(".ww-files__tile")!.style.animationDelay).toBe("");
    reduced.unmount();
    const { container } = render(<SceneRenderer slide={fixture} active reducedMotion={false} />);
    expect(container.querySelector(".ww-files__grid--anim")).not.toBeNull();
    // The bottom row lands first.
    const tiles = [...container.querySelectorAll<HTMLElement>(".ww-files__tile")];
    expect(parseInt(tiles[36]!.style.animationDelay)).toBeLessThan(parseInt(tiles[0]!.style.animationDelay));
  });

  it("draws one tile per file for small totals and copes without a type breakdown", () => {
    const small = withData({ total: 12, bound: "exact", families: [], locations: [], facts: ["Your busiest file month was May"] }, "12 files created or edited");
    const { container } = render(<SceneRenderer slide={small} active={false} reducedMotion />);
    expect(container.querySelectorAll(".ww-files__tile")).toHaveLength(12);
    expect(container.textContent).toContain("Each tile is one file");
    expect(container.querySelector(".ww-files__legend")).toBeNull();
    expect(container.querySelector('[role="img"]')!.getAttribute("aria-label")).toBe("12 files");
  });

  it("never says 'about 1 files' when a tile stands for slightly more than one file", () => {
    const slide = withData({ total: 56, bound: "lower-bound", families: [], locations: [], facts: ["Your busiest file month was May"] }, "56+ files created or edited");
    const { container } = render(<SceneRenderer slide={slide} active={false} reducedMotion />);
    expect(container.textContent).toContain("Each tile is about one file");
    expect(container.textContent).not.toContain("1 files");
  });

  it("falls back to the whole headline when the number is written in another locale", () => {
    const de = withData({ total: 2604 }, "2.604+ Dateien erstellt oder bearbeitet");
    const { container } = render(<SceneRenderer slide={de} active={false} reducedMotion />);
    expect(container.querySelector("h2")?.textContent).toContain("2.604+ Dateien erstellt oder bearbeitet");
  });
});
