import { describe, expect, it } from "vitest";
import { hubTitle } from "./ReportHub";

describe("the report hub's title", () => {
  it("reads naturally for every kind of period", () => {
    expect(hubTitle("Niamh", { kind: "rolling-12-months", label: "the last 12 months", end: "2026-12-08" })).toBe("Niamh's last 12 months");
    expect(hubTitle("Niamh", { kind: "calendar-year", label: "2026", end: "2026-12-31" })).toBe("Niamh's 2026");
    expect(hubTitle("Niamh", { kind: "custom", label: "Atlas launch", name: "Atlas launch", end: "2026-11-30" })).toBe("Niamh's Atlas launch");
    expect(hubTitle("Niamh", { kind: "custom", label: "Promotion period", name: "Promotion period", end: "2026-11-30" })).toBe("Niamh's promotion period");
  });
});
