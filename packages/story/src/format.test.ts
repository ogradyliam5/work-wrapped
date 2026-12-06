import { describe, expect, it } from "vitest";
import { chooseLine, footnote, pickIndex, provenanceOf } from "./copy";
import { clampText, fitHeadline, formatHours, formatNumber, formatPercent, joinList } from "./format";

describe("formatNumber", () => {
  it("uses locale grouping and sensible decimals", () => {
    expect(formatNumber(14865, "en-GB")).toBe("14,865");
    expect(formatNumber(14865, "de-DE")).toBe("14.865");
    expect(formatNumber(7.46, "en-GB")).toBe("7.5");
    expect(formatNumber(618.5, "en-GB")).toBe("619");
    expect(formatNumber(1234.5678, "en-GB", 2)).toBe("1,234.57");
  });

  it("survives bad input", () => {
    expect(formatNumber(Number.NaN, "en-GB")).toBe("0");
    expect(formatNumber(1200, "not a locale")).toBe("1,200");
  });
});

describe("formatHours", () => {
  it("reads naturally", () => {
    expect(formatHours(0)).toBe("0 hours");
    expect(formatHours(0.5)).toBe("30 minutes");
    expect(formatHours(1 / 60)).toBe("1 minute");
    expect(formatHours(1)).toBe("1 hour");
    expect(formatHours(7.5)).toBe("7.5 hours");
    expect(formatHours(618.5)).toBe("619 hours");
    expect(formatHours(1234)).toBe("1,234 hours");
  });
});

describe("text helpers", () => {
  it("formats percentages and lists", () => {
    expect(formatPercent(0.38)).toBe("38%");
    expect(formatPercent(0.001)).toBe("<1%");
    expect(joinList(["a"])).toBe("a");
    expect(joinList(["a", "b"])).toBe("a and b");
    expect(joinList(["a", "b", "c"])).toBe("a, b and c");
  });

  it("clamps on word boundaries", () => {
    const t = clampText("The Extraordinarily Long Regional Platform Consolidation Programme was your biggest story", 60);
    expect(t.length).toBeLessThanOrEqual(60);
    expect(t.endsWith("…")).toBe(true);
    expect(clampText("short", 60)).toBe("short");
  });

  it("fits narrative text to a headline only when it is short enough", () => {
    expect(fitHeadline("A year of launches.")).toBe("A year of launches.");
    expect(fitHeadline("A year of launches. And a great many other things that will not fit in a headline at all.")).toBe("A year of launches.");
    expect(fitHeadline("x".repeat(80))).toBeUndefined();
  });
});

describe("copy selection", () => {
  it("is deterministic and skips phrasings that don't apply or are too long", () => {
    const variants = [() => undefined, () => "x".repeat(70), () => "Fits nicely"];
    expect(chooseLine("seed", "slot", variants, null)).toBe("Fits nicely");
    expect(pickIndex("seed", "slot", 5)).toBe(pickIndex("seed", "slot", 5));
    const many = new Set(Array.from({ length: 20 }, (_, i) => pickIndex(`seed-${i}`, "slot", 4)));
    expect(many.size).toBeGreaterThan(1);
  });

  it("clamps when nothing fits", () => {
    const out = chooseLine("s", "t", [() => "word ".repeat(30)], null);
    expect(out.length).toBeLessThanOrEqual(60);
  });

  it("builds footnotes and provenance lists cleanly", () => {
    expect(footnote("One", undefined, false, "Two.", "One")).toBe("One. Two.");
    expect(footnote()).toBeUndefined();
    expect(provenanceOf("user", ["heuristic", undefined], "heuristic")).toEqual(["heuristic", "user"]);
    expect(provenanceOf()).toEqual(["deterministic"]);
  });
});
