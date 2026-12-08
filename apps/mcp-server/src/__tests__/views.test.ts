import { beforeAll, describe, expect, it } from "vitest";
import { UserPreferences, WrappedSlide, type WrappedReport } from "@workwrapped/schema";
import { loadDemoReport } from "../demo";
import { excludedCollaboratorIds, plainCompleteness, reportSummary, visibleSlides } from "../views";

let demo: WrappedReport;
beforeAll(async () => {
  demo = (await loadDemoReport({ year: 2026 })).report;
});

const prefs = (excludedPeople: string[] = []) => ({ ...UserPreferences.parse({ userId: "me" }), excludedPeople });
const people = (slides: WrappedSlide[]) => slides.filter((s) => ["circle", "connections", "new-connections"].includes(s.scene));

describe("visibleSlides", () => {
  it("keeps excluded people out of every people scene, by id, e-mail or name", () => {
    const shown = people(visibleSlides(demo));
    expect(shown.length).toBeGreaterThan(0);
    const ids = new Set(shown.flatMap((s) => (s.scene === "circle" ? s.data.nodes.map((n) => n.id) : s.scene === "connections" || s.scene === "new-connections" ? s.data.people.map((p) => p.id) : [])));
    const target = demo.collaborators.find((c) => ids.has(c.id))!;
    for (const key of [target.id, target.displayName.toUpperCase(), ...(target.email ? [target.email] : [])]) {
      expect(excludedCollaboratorIds(demo, prefs([key]))).toEqual(new Set([target.id]));
      for (const s of people(visibleSlides(demo, prefs([key])))) expect(JSON.stringify(s.data)).not.toContain(`"${target.id}"`);
    }
    const circle = visibleSlides(demo, prefs([target.id])).find((s) => s.scene === "circle");
    const before = visibleSlides(demo).find((s) => s.scene === "circle");
    if (circle?.scene === "circle" && before?.scene === "circle" && before.data.nodes.some((n) => n.id === target.id)) {
      expect(circle.data.collaboratorCount).toBe(before.data.collaboratorCount - 1);
    }
  });

  it("draws the timeline over the story's period, also for stories saved before the timeline carried it", () => {
    const old: WrappedReport = structuredClone(demo);
    // A timeline slide as stories saved it before it carried the period.
    old.slides = [
      ...old.slides.filter((s) => s.scene !== "milestones-timeline"),
      WrappedSlide.parse({ id: "s_timeline_old", order: 99, palette: "ember", scene: "milestones-timeline", headline: "Your milestones", data: { entries: [{ date: `${old.period.start}T09:00:00.000Z`, label: "Kick-off", kind: "milestone" }] } }),
    ];
    const shown = visibleSlides(old).find((s) => s.scene === "milestones-timeline");
    expect(shown?.scene === "milestones-timeline" && shown.data).toMatchObject({ start: old.period.start, end: old.period.end });
  });
});

describe("plainCompleteness", () => {
  const metric = (completeness: WrappedReport["metrics"][number]["completeness"], sources: WrappedReport["metrics"][number]["sources"] = ["calendar"]) =>
    ({ ...demo.metrics[0]!, completeness, sources }) as WrappedReport["metrics"][number];
  const withCoverage = (status: "complete" | "partial", notes: string[]) => ({
    ...demo,
    coverage: demo.coverage.map((c) => (c.source === "calendar" ? { ...c, status, notes } : c)),
  });

  it("says 'partial' only when a source really stopped early or failed", () => {
    expect(plainCompleteness(withCoverage("partial", ["Stopped after 30 minutes of reading."]), metric("complete"))).toBe("partial");
    expect(plainCompleteness(withCoverage("complete", []), metric("partial"))).toBe("partial");
    expect(plainCompleteness(withCoverage("complete", []), metric("complete"))).toBe("complete");
  });

  it("calls a search-based lower bound 'from-search' and keeps estimates", () => {
    expect(plainCompleteness(withCoverage("complete", []), metric("lower-bound", ["files"]))).toBe("from-search");
    expect(plainCompleteness(withCoverage("complete", []), metric("estimate"))).toBe("estimate");
  });

  it("is what the summary tells the model", () => {
    const summary = reportSummary(demo, prefs());
    for (const m of summary.headlineMetrics) expect(["complete", "partial", "from-search", "estimate"]).toContain(m.completeness);
  });
});
