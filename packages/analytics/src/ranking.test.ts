import { describe, expect, it } from "vitest";
import type { EventCandidate, Project } from "@workwrapped/schema";
import { normaliseWeights, DEFAULT_WEIGHTS } from "./options";
import { rankEvents } from "./ranking";
import { classifyTrend } from "./themes";
import { dataset } from "./test/builders";

let n = 0;
function ev(p: Partial<EventCandidate> & { month: string }): EventCandidate {
  n++;
  return {
    id: `e${String(n).padStart(3, "0")}`,
    date: `${p.month}-10T10:00:00.000Z`,
    type: "go-live",
    title: `event ${n}`,
    description: "",
    assertion: "completed",
    contribution: "led",
    quantities: [],
    evidenceIds: [`ev${n}`],
    sourceTypes: ["mail-sent"],
    scores: { milestone: 0.9, contribution: 1, corroboration: 0.5, projectRelevance: 0, quantitative: 0, uniqueness: 0, total: 0 },
    importance: 0,
    confidence: "likely",
    verification: "unverified",
    provider: "analytics",
    provenance: "heuristic",
    uncertainties: [],
    reviewState: "pending",
    clusterKey: `ck${n}`,
    researchCandidate: false,
    signals: [],
    ...p,
  };
}

const project = (id: string, score: number): Project => ({
  id,
  name: id,
  status: "inferred",
  provenance: "heuristic",
  aliases: [],
  keywords: [],
  codes: [],
  firstActivity: "2026-01-01T00:00:00.000Z",
  lastActivity: "2026-12-01T00:00:00.000Z",
  activityByMonth: {},
  totalActivity: 1,
  share: 0.5,
  collaboratorIds: [],
  evidenceIds: [],
  signals: { subjects: 0, meetingSeries: 0, channels: 0, files: 0, tasks: 0, chats: 0 },
  score,
});

const ds = dataset();
const busy: Record<string, number> = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`2026-${String(i + 1).padStart(2, "0")}`, 100]));
busy["2026-08"] = 5;

describe("rankEvents", () => {
  it("normalises configurable weights", () => {
    const w = normaliseWeights({ milestone: 3, contribution: 1, corroboration: 0, projectRelevance: 0, quantitative: 0, uniqueness: 0 });
    expect(w.milestone).toBeCloseTo(0.75);
    expect(Object.values(normaliseWeights()).reduce((s, x) => s + x, 0)).toBeCloseTo(1);
    expect(normaliseWeights(DEFAULT_WEIGHTS).milestone).toBeCloseTo(0.3);
  });

  it("keeps an important event from a quiet month and caps any single project's share", () => {
    const events = [
      ...Array.from({ length: 12 }, () => ev({ month: "2026-06", projectId: "A" })),
      ev({ month: "2026-08", projectId: "B", scores: { milestone: 0.85, contribution: 0.7, corroboration: 0.25, projectRelevance: 0, quantitative: 0, uniqueness: 0, total: 0 } }),
      ...Array.from({ length: 3 }, () => ev({ month: "2026-03", projectId: "C", scores: { milestone: 0.6, contribution: 0.7, corroboration: 0.25, projectRelevance: 0, quantitative: 0, uniqueness: 0, total: 0 } })),
    ];
    const res = rankEvents(events, ds, { projects: [project("A", 1), project("B", 0.3), project("C", 0.3)], monthlyActivity: busy }, { funnel: { highlights: { min: 1, max: 10 } } });
    const quiet = events.find((e) => e.month === "2026-08")!;
    expect(res.highlightIds).toContain(quiet.id);
    const byId = new Map(res.events.map((e) => [e.id, e] as const));
    const fromA = res.highlightIds.filter((id) => byId.get(id)?.projectId === "A").length;
    expect(fromA).toBeLessThanOrEqual(4); // ceil(0.4 * 10)
    expect(res.highlightIds.length).toBeLessThanOrEqual(10);
    expect(byId.get(quiet.id)!.scores.uniqueness).toBeGreaterThan(byId.get(events[0]!.id)!.scores.uniqueness);
  });

  it("never fills the highlight target with weak or non-completed events", () => {
    const events = [
      ev({ month: "2026-02" }),
      ev({ month: "2026-03", assertion: "planned", confidence: "unverified" }),
      ev({ month: "2026-04", confidence: "possible" }),
      ev({ month: "2026-05", contribution: "mentioned", confidence: "unverified" }),
      ev({ month: "2026-06", assertion: "negated", confidence: "contradicted" }),
    ];
    const res = rankEvents(events, ds, { monthlyActivity: busy });
    expect(res.highlightIds).toEqual([events[0]!.id]);
  });

  it("flags important but weakly evidenced events as research candidates", () => {
    const events = [ev({ month: "2026-02", confidence: "possible" }), ev({ month: "2026-03" })];
    const res = rankEvents(events, ds, { monthlyActivity: busy });
    const flagged = res.events.filter((e) => e.researchCandidate).map((e) => e.id);
    expect(flagged).toEqual([events[0]!.id]);
    expect(res.highlightIds).not.toContain(events[0]!.id);
  });

  it("keeps confidence separate from importance and stays deterministic", () => {
    const events = [ev({ month: "2026-02", confidence: "possible" }), ev({ month: "2026-02" })];
    const a = rankEvents(events, ds, { monthlyActivity: busy });
    const b = rankEvents([...events].reverse(), ds, { monthlyActivity: busy });
    expect(a.events[0]!.importance).toBe(a.events[1]!.importance);
    expect(a).toEqual(b);
  });
});

describe("classifyTrend", () => {
  it.each([
    [[0, 0, 0, 0, 0, 0, 2, 4, 6, 8, 9, 9], "rising"],
    [[9, 9, 8, 7, 6, 5, 1, 1, 1, 0, 0, 0], "fading"],
    [[5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5], "steady"],
    [[0, 0, 0, 1, 20, 18, 0, 0, 0, 0, 0, 1], "seasonal"],
  ] as const)("%j -> %s", (series, trend) => {
    expect(classifyTrend(series)).toBe(trend);
  });
});
