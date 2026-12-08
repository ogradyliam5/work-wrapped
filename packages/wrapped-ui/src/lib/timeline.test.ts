import { describe, expect, it } from "vitest";
import { fitLabels, monthTicks, placeLabels, spanFraction, timelineSpan } from "./timeline";

/** True when no two labels (centre ± height/2) come closer than `gap`. */
function noOverlap(centres: number[], heights: number[], gap: number): boolean {
  for (let i = 1; i < centres.length; i++) {
    const prevBottom = centres[i - 1]! + heights[i - 1]! / 2;
    const top = centres[i]! - heights[i]! / 2;
    if (top < prevBottom + gap - 0.01) return false;
  }
  return true;
}

describe("timelineSpan", () => {
  it("covers the story's period, end day included", () => {
    const span = timelineSpan([], "2026-03-01", "2026-08-31");
    expect(new Date(span.start).toISOString().slice(0, 10)).toBe("2026-03-01");
    expect(new Date(span.end).toISOString().slice(0, 10)).toBe("2026-09-01");
  });

  it("falls back to the calendar years of the entries for stories saved without a period", () => {
    const span = timelineSpan(["2026-04-27T09:00:00Z", "2026-12-04T09:00:00Z"]);
    expect(new Date(span.start).toISOString().slice(0, 10)).toBe("2026-01-01");
    expect(new Date(span.end).toISOString().slice(0, 10)).toBe("2027-01-01");
  });

  it("falls back to the months the entries cover when they cross a year boundary", () => {
    const span = timelineSpan(["2025-12-10T09:00:00Z", "2026-02-10T09:00:00Z", "2026-12-05T09:00:00Z"]);
    expect(new Date(span.start).toISOString().slice(0, 10)).toBe("2025-12-01");
    expect(new Date(span.end).toISOString().slice(0, 10)).toBe("2027-01-01");
  });

  it("keeps dates in order across a year boundary", () => {
    const span = timelineSpan([], "2025-12-08", "2026-12-07");
    const dec25 = spanFraction("2025-12-18T09:00:00Z", span);
    const feb26 = spanFraction("2026-02-10T09:00:00Z", span);
    const dec26 = spanFraction("2026-12-05T09:00:00Z", span);
    expect(dec25).toBeLessThan(0.05);
    expect(dec25).toBeLessThan(feb26);
    expect(feb26).toBeLessThan(dec26);
    expect(dec26).toBeGreaterThan(0.95);
  });
});

describe("monthTicks", () => {
  it("labels January to December for a calendar year, without years", () => {
    const ticks = monthTicks(timelineSpan([], "2026-01-01", "2026-12-31"), 600);
    expect(ticks.map((t) => t.month)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(ticks.every((t) => !t.showYear)).toBe(true);
    expect(ticks[0]!.fraction).toBe(0);
  });

  it("starts at the period's first month for a custom period", () => {
    const ticks = monthTicks(timelineSpan([], "2026-03-01", "2026-12-07"), 600);
    expect(ticks[0]).toMatchObject({ month: 2, fraction: 0 });
    expect(ticks.at(-1)!.month).toBe(11);
  });

  it("shows the year where a rolling period crosses into a new one", () => {
    const ticks = monthTicks(timelineSpan([], "2025-12-08", "2026-12-07"), 600);
    expect(ticks[0]).toMatchObject({ month: 11, year: 2025, showYear: true });
    const jan = ticks.find((t) => t.month === 0)!;
    expect(jan).toMatchObject({ year: 2026, showYear: true });
    expect(ticks.filter((t) => t.showYear)).toHaveLength(2);
  });

  it("drops a partial first month that would crowd the next one", () => {
    const ticks = monthTicks(timelineSpan([], "2026-03-29", "2026-09-30"), 300);
    expect(ticks[0]!.month).toBe(3);
  });

  it("labels the months of a period that starts just before New Year, even when its first month has no room", () => {
    const height = 345;
    const ticks = monthTicks(timelineSpan([], "2025-12-01", "2026-12-31"), height);
    expect(ticks.length).toBeGreaterThanOrEqual(5);
    expect(ticks.find((t) => t.year === 2026)).toMatchObject({ month: 0, showYear: true });
    for (let i = 1; i < ticks.length; i++) {
      const space = (ticks[i]!.fraction - ticks[i - 1]!.fraction) * height;
      expect(space).toBeGreaterThanOrEqual(ticks[i - 1]!.showYear ? 32 : 20);
    }
  });

  it("keeps January first when a short calendar-year line thins out", () => {
    const ticks = monthTicks(timelineSpan([], "2026-01-01", "2026-12-31"), 200);
    expect(ticks.map((t) => t.month)).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it("leaves room under a mark for its year", () => {
    const height = 330;
    const ticks = monthTicks(timelineSpan([], "2025-01-01", "2026-12-31"), height);
    for (let i = 1; i < ticks.length; i++) {
      const space = (ticks[i]!.fraction - ticks[i - 1]!.fraction) * height;
      expect(space).toBeGreaterThanOrEqual(ticks[i - 1]!.showYear ? 32 : 20);
    }
  });

  it("thins ticks so they never crowd a short timeline", () => {
    const height = 200;
    const ticks = monthTicks(timelineSpan([], "2025-01-01", "2026-12-31"), height);
    expect(ticks.length).toBeLessThanOrEqual(12);
    for (let i = 1; i < ticks.length; i++) expect((ticks[i]!.fraction - ticks[i - 1]!.fraction) * height).toBeGreaterThanOrEqual(20);
    expect(ticks.filter((t) => t.showYear).map((t) => t.year)).toEqual([2025, 2026]);
  });
});

describe("placeLabels", () => {
  it("leaves labels on their dates when there is room", () => {
    const placed = placeLabels([50, 200, 350], [20, 20, 20], 400, 4)!;
    expect(placed).toEqual([50, 200, 350]);
  });

  it("spreads a cluster evenly around its dates instead of pushing it all one way", () => {
    const heights = [30, 30, 30];
    const placed = placeLabels([200, 201, 202], heights, 400, 4)!;
    expect(noOverlap(placed, heights, 4)).toBe(true);
    expect(placed[0]!).toBeLessThan(200);
    expect(placed[2]!).toBeGreaterThan(202);
    expect((placed[0]! + placed[2]!) / 2).toBeCloseTo(201, 5);
  });

  it("never overlaps, whatever the label heights, and stays inside the timeline", () => {
    const ideal = [5, 6, 7, 8, 120, 121, 300, 395, 396, 399];
    const heights = [15, 30, 45, 15, 30, 15, 30, 15, 30, 15];
    const placed = placeLabels(ideal, heights, 400, 5)!;
    expect(noOverlap(placed, heights, 5)).toBe(true);
    expect(placed[0]! - heights[0]! / 2).toBeGreaterThanOrEqual(0);
    expect(placed.at(-1)! + heights.at(-1)! / 2).toBeLessThanOrEqual(400.01);
  });

  it("reports when the labels can't all fit", () => {
    expect(placeLabels([10, 20, 30], [40, 40, 40], 100, 4)).toBeNull();
  });
});

describe("fitLabels", () => {
  const ideal = [100, 102, 104, 106, 108, 110];
  const priority = [0, 5, 1, 4, 3, 2];

  it("keeps wrapped labels when they fit", () => {
    const fit = fitLabels({ ideal, natural: ideal.map(() => 30), compact: ideal.map(() => 15), priority, height: 400, gap: 4 });
    expect(fit.compact.every((c) => !c)).toBe(true);
    expect(fit.dropped.every((d) => !d)).toBe(true);
  });

  it("shortens only as many labels as it must, those that save the most first", () => {
    // Wrapped: 15+45+30+15+45+15 = 165, plus 5 gaps of 4 = 185. One line each: 6 x 15 + 20 = 110.
    const natural = [15, 45, 30, 15, 45, 15];
    const fit = fitLabels({ ideal, natural, compact: ideal.map(() => 15), priority, height: 150, gap: 4 });
    // Shortening the two 45px labels saves 60: 125 fits in 150; the 30px label keeps wrapping.
    expect(fit.compact).toEqual([false, true, false, false, true, false]);
    expect(fit.dropped.every((d) => !d)).toBe(true);
    const heights = natural.map((h, i) => (fit.compact[i] ? 15 : h));
    expect(noOverlap(fit.centres, heights, 4)).toBe(true);
  });

  it("puts labels on one line before leaving anything out", () => {
    // Wrapped: 6 x 40 + 20 = 260. Five on one line: 5 x 15 + 40 + 20 = 135 fits in 150.
    const fit = fitLabels({ ideal, natural: ideal.map(() => 40), compact: ideal.map(() => 15), priority, height: 150, gap: 4 });
    expect(fit.compact.filter(Boolean)).toHaveLength(5);
    expect(fit.dropped.every((d) => !d)).toBe(true);
    expect(noOverlap(fit.centres, fit.compact.map((c) => (c ? 15 : 40)), 4)).toBe(true);
  });

  it("leaves out the least important entries, and only as many as needed", () => {
    const fit = fitLabels({ ideal, natural: ideal.map(() => 40), compact: ideal.map(() => 20), priority, height: 90, gap: 4 });
    // Room for 3 labels of 20px with 4px gaps (68px) but not 4 (92px).
    expect(fit.dropped.filter(Boolean)).toHaveLength(3);
    expect(fit.dropped[1]).toBe(true); // priority 5
    expect(fit.dropped[3]).toBe(true); // priority 4
    expect(fit.dropped[4]).toBe(true); // priority 3
    const keep = fit.centres.map((_, i) => i).filter((i) => !fit.dropped[i]);
    // With three left, two on one line (20+20+40+8 = 88) is enough; the third keeps wrapping.
    expect(keep.filter((i) => fit.compact[i])).toHaveLength(2);
    const heights = keep.map((i) => (fit.compact[i] ? 20 : 40));
    expect(noOverlap(keep.map((i) => fit.centres[i]!), heights, 4)).toBe(true);
  });

  it("keeps left-out labels inside the line too", () => {
    const fit = fitLabels({ ideal: [10, 20, 395], natural: [40, 40, 40], compact: [30, 30, 30], priority: [0, 1, 5], height: 70, gap: 4 });
    expect(fit.dropped).toEqual([false, false, true]);
    expect(fit.centres[2]! + 20).toBeLessThanOrEqual(70);
  });

    it("always keeps the most important entry", () => {
    const fit = fitLabels({ ideal: [50, 60], natural: [80, 80], compact: [60, 60], priority: [2, 0], height: 40, gap: 4 });
    expect(fit.dropped).toEqual([true, false]);
  });
});
