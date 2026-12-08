import { UserPreferences } from "@workwrapped/schema";
import { describe, expect, it } from "vitest";
import { runPipeline, type GenerationProgress } from "./run";

const today = () => new Date("2026-12-06T12:00:00Z");

describe("runPipeline (demo)", () => {
  it("builds a demo story that honours the chosen sources and period", async () => {
    const report = await runPipeline({
      demo: true,
      settings: { period: { kind: "custom", start: "2026-03-01", end: "2026-08-31", label: "March – August 2026" }, contentAccess: "metadata-only", sources: ["mail-sent", "mail-received"] },
      preferences: UserPreferences.parse({ userId: "me" }),
      onProgress: () => {},
      now: today,
    });
    expect(report.period.start).toBe("2026-03-01");
    expect(report.metrics.some((m) => m.id.startsWith("meetings."))).toBe(false);
    expect(report.slides.length).toBeGreaterThanOrEqual(3);
  });

  it("reports progress stages in order", async () => {
    const seen: GenerationProgress["stage"][] = [];
    await runPipeline({
      demo: true,
      settings: { period: { kind: "calendar-year", start: "2026-01-01", end: "2026-12-06", label: "2026" }, contentAccess: "metadata-only", sources: ["mail-sent", "mail-received", "calendar"] },
      preferences: UserPreferences.parse({ userId: "me" }),
      onProgress: (p) => {
        if (seen.at(-1) !== p.stage) seen.push(p.stage);
      },
      now: today,
    });
    expect(seen).toEqual(["acquiring", "analysing"]);
  });
});
