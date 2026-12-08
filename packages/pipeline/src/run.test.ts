import { UserPreferences } from "@workwrapped/schema";
import { describe, expect, it } from "vitest";
import { progressMessage, runPipeline, type GenerationProgress } from "./run";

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

  it("plans the Intro knowing where the story was built", async () => {
    const run = (builtOn?: "device" | "server") =>
      runPipeline({
        demo: true,
        ...(builtOn ? { builtOn } : {}),
        settings: { period: { kind: "calendar-year", start: "2026-01-01", end: "2026-12-06", label: "2026" }, contentAccess: "metadata-only", sources: ["calendar"] },
        preferences: UserPreferences.parse({ userId: "me" }),
        onProgress: () => {},
        now: today,
      });
    const introOf = (r: Awaited<ReturnType<typeof run>>) => r.slides.find((s) => s.scene === "intro")?.data as { builtOn?: string } | undefined;
    const server = await run("server");
    expect(server.builtOn).toBe("server");
    expect(introOf(server)?.builtOn).toBe("server");
    expect(introOf(await run())?.builtOn).toBe("device");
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

  it("plays the whole sample year when the chosen period is outside it, instead of an empty story", async () => {
    for (const period of [
      { kind: "calendar-year" as const, start: "2025-01-01", end: "2025-12-31", label: "2025" },
      { kind: "calendar-year" as const, start: "2027-01-01", end: "2027-01-01", label: "2027" },
    ]) {
      const report = await runPipeline({
        demo: true,
        settings: { period, contentAccess: "metadata-only", sources: ["mail-sent", "mail-received", "calendar", "teams-chat", "files", "planner", "todo"] },
        preferences: UserPreferences.parse({ userId: "me" }),
        onProgress: () => {},
        now: today,
      });
      expect(report.period.start, period.label).toBe("2026-01-01");
      expect(report.slides.length, period.label).toBeGreaterThanOrEqual(10);
    }
  });

  it("tells the sample year without 'at least' in any headline and without '+' on the summary", async () => {
    const report = await runPipeline({
      demo: true,
      settings: { period: { kind: "calendar-year", start: "2026-01-01", end: "2026-12-06", label: "2026" }, contentAccess: "metadata-only", sources: ["mail-sent", "mail-received", "calendar", "teams-chat", "files", "planner", "todo"] },
      preferences: UserPreferences.parse({ userId: "me" }),
      onProgress: () => {},
      now: today,
    });
    for (const s of report.slides) expect(`${s.kicker ?? ""} ${s.headline}`, s.scene).not.toMatch(/at least/i);
    const summary = report.slides.find((s) => s.scene === "summary")!;
    expect(JSON.stringify((summary.data as { stats: unknown }).stats)).not.toMatch(/\d\+/);
  });
});

describe("progress wording", () => {
  it("says 'of about' in progress when a total is expected", () => {
    expect(progressMessage("Emails sent", 12_000, 150_000)).toBe("Reading Emails sent (12,000 of about 150,000)");
    expect(progressMessage("Emails sent", 12_000)).toBe("Reading Emails sent (12,000 so far)");
  });
});

