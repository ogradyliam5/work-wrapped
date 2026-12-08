import { describe, expect, it } from "vitest";
import { periodPresets, rangeLabel, resolvePeriodChoice } from "./period";

describe("periods", () => {
  const today = new Date("2026-12-06T10:00:00Z");
  const ok = (r: ReturnType<typeof resolvePeriodChoice>) => {
    if (!r.ok) throw new Error(r.error);
    return r.period;
  };

  it("defaults to this year so far", () => {
    expect(ok(resolvePeriodChoice({}, today))).toEqual({ kind: "calendar-year", start: "2026-01-01", end: "2026-12-06", label: "2026" });
  });

  it("takes any dates, names them, and labels unnamed ones readably", () => {
    expect(ok(resolvePeriodChoice({ from: "2026-03-01", to: "2026-08-31", name: "  Promotion   period " }, today))).toEqual({
      kind: "custom",
      start: "2026-03-01",
      end: "2026-08-31",
      name: "Promotion period",
      label: "Promotion period",
    });
    expect(ok(resolvePeriodChoice({ from: "2026-03-01", to: "2026-08-31" }, today)).label).toBe("March – August 2026");
    expect(ok(resolvePeriodChoice({ from: "2026-03-03" }, today))).toMatchObject({ end: "2026-12-06", label: "3 Mar – 6 Dec 2026" });
    expect(ok(resolvePeriodChoice({ from: "2025-09-01", to: "2026-02-28" }, today)).label).toBe("September 2025 – February 2026");
  });

  it("offers rolling periods that end today", () => {
    expect(ok(resolvePeriodChoice({ preset: "last-12-months" }, today))).toMatchObject({ kind: "rolling-12-months", start: "2025-12-07", end: "2026-12-06", label: "the last 12 months" });
    expect(ok(resolvePeriodChoice({ preset: "last-6-months" }, today))).toMatchObject({ kind: "custom", start: "2026-06-07", end: "2026-12-06" });
  });

  it("clamps an end date in the future to today", () => {
    expect(ok(resolvePeriodChoice({ from: "2026-11-01", to: "2027-03-01" }, today)).end).toBe("2026-12-06");
  });

  it.each([
    [{ from: "2026-08-31", to: "2026-03-01" }, /before the start/],
    [{ from: "2027-01-01" }, /hasn't started/],
    [{ from: "2026-12-03" }, /at least 7 days/],
    [{ from: "2023-01-01", to: "2026-01-01" }, /two years or less/],
    [{ from: "2014-06-01", to: "2014-12-01" }, /2015/],
    [{ from: "2026-02-30" }, /real dates/],
    [{ to: "2026-05-01" }, /starts/],
    [{ year: 2027 }, /hasn't started/],
  ])("refuses %o", (req, message) => {
    const r = resolvePeriodChoice(req, today);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(message);
  });

  it("labels ranges by whole months when they line up, and by days when they don't", () => {
    expect(rangeLabel("2026-04-01", "2026-04-30")).toBe("April 2026");
    expect(rangeLabel("2026-04-15", "2026-06-10")).toBe("15 Apr – 10 Jun 2026");
  });

  it("offers this year, last year and rolling periods in the setup view", () => {
    expect(periodPresets(today).map((p) => [p.id, p.label])).toEqual([
      ["this-year", "2026 so far"],
      ["last-year", "2025"],
      ["last-12-months", "Last 12 months"],
      ["last-6-months", "Last 6 months"],
    ]);
  });
});

describe("period names", () => {
  it("cleans odd period names", () => {
    const today = new Date("2026-12-06T12:00:00Z");
    const spaces = resolvePeriodChoice({ from: "2026-03-01", to: "2026-08-31", name: "    " }, today);
    expect(spaces.ok && spaces.period.name).toBeFalsy();
    expect(spaces.ok && spaces.period.label).toBe("March – August 2026");
    const long = resolvePeriodChoice({ from: "2026-03-01", to: "2026-08-31", name: "x".repeat(150) }, today);
    expect(long.ok && long.period.name?.length).toBe(60);
    const emoji = resolvePeriodChoice({ from: "2026-03-01", to: "2026-08-31", name: "Launch 🚀" }, today);
    expect(emoji.ok && emoji.period.label).toBe("Launch 🚀");
  });
});
