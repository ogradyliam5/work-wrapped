import { describe, expect, it } from "vitest";
import type { SceneKind, WrappedSlide } from "@workwrapped/schema";
import { cloneRich, richReport } from "./fixtures/report.fixture";
import { sparseReport } from "./fixtures/sparse.fixture";
import { event } from "./fixtures/builders";
import {
  assignPalettes,
  buildSummaryStats,
  deriveArchetype,
  lookingAhead,
  planShareOptions,
  planSlides,
  signaturePalette,
} from "./index";

describe("deriveArchetype", () => {
  it("finds the Builder in a year of launches and go-lives, with work-only basis", () => {
    const a = deriveArchetype(richReport)!;
    expect(a.id).toBe("builder");
    expect(a.label).toBe("The Builder");
    expect(a.basis.length).toBeGreaterThan(0);
    expect(a.basis.join(" ")).toMatch(/launches, deployments or go-lives/);
  });

  it("returns undefined when signals are weak", () => {
    expect(deriveArchetype(sparseReport)).toBeUndefined();
  });

  it("recognises a problem-solver from resolved issues", () => {
    const r = cloneRich();
    r.achievements = [];
    r.metrics = r.metrics.filter((m) => !["collaborators.new", "meetings.organised", "tasks.completed"].includes(m.id));
    r.collaborators = r.collaborators.map((c) => ({ ...c, isNew: false, activeMonths: Math.min(c.activeMonths, 3) }));
    r.themes = r.themes.slice(0, 3);
    r.events = [
      event({ id: "x1", date: "2026-02-01T10:00:00Z", type: "issue-resolution", title: "Fixed A", importance: 0.7, confidence: "confirmed" }),
      event({ id: "x2", date: "2026-05-01T10:00:00Z", type: "issue-resolution", title: "Fixed B", importance: 0.7 }),
      event({ id: "x3", date: "2026-09-01T10:00:00Z", type: "issue-resolution", title: "Fixed C", importance: 0.7 }),
      event({ id: "x4", date: "2026-10-01T10:00:00Z", type: "issue-resolution", title: "Planned fix", assertion: "planned", importance: 0.9 }),
    ];
    const a = deriveArchetype(r)!;
    expect(a.id).toBe("problem-solver");
    expect(a.basis).toEqual(["3 issues resolved"]);
  });

  it("recognises a connector from breadth and new collaborators", () => {
    const r = cloneRich();
    r.events = [];
    r.achievements = [];
    r.metrics = r.metrics.filter((m) => !["meetings.organised"].includes(m.id));
    r.collaborators = r.collaborators.map((c) => ({ ...c, activeMonths: Math.min(c.activeMonths, 4) }));
    r.themes = r.themes.slice(0, 3);
    expect(deriveArchetype(r)?.id).toBe("connector");
  });
});

describe("lookingAhead", () => {
  it("offers 2–4 gentle, data-grounded invitations", () => {
    const s = lookingAhead(richReport);
    expect(s.length).toBeGreaterThanOrEqual(2);
    expect(s.length).toBeLessThanOrEqual(4);
    const all = s.join(" ");
    expect(all).toMatch(/Data quality|Automation/); // rising themes
    expect(all).toMatch(/Harbour Data Platform/); // Q4 momentum
    for (const line of s) {
      expect(line).toMatch(/\?$/); // phrased as a question / invitation
      expect(line).not.toMatch(/\b(should|must|need to|failed|underperform)/i);
    }
    expect(new Set(s).size).toBe(s.length);
  });

  it("still finds something to reflect on in a sparse year", () => {
    const s = lookingAhead(sparseReport);
    expect(s.length).toBeGreaterThanOrEqual(2);
  });
});

describe("buildSummaryStats", () => {
  it("formats stats for the locale and marks lower bounds", () => {
    const stats = buildSummaryStats(sparseReport);
    expect(stats.length).toBeLessThanOrEqual(6);
    expect(stats.find((s) => s.label === "Hours of scheduled meetings")?.value).toBe("231+"); // 231.x hours, a lower bound: rounded down so "+" never overstates
    expect(stats.find((s) => s.label === "Emails sent")?.value).toBe("1,204");
    expect(stats.map((s) => s.label)).not.toContain("Chat messages sent"); // denied source
    expect(stats.map((s) => s.label)).not.toContain("New collaborators"); // fewer than three
  });

  it("is source-diverse: one stat per source before any source gets a second", () => {
    // Rich year: seven sources have values, so each of the first six gets exactly one stat.
    expect(buildSummaryStats(richReport).map((s) => s.label)).toEqual([
      "People you worked with",
      "Hours of scheduled meetings",
      "Emails sent",
      "Chat messages sent",
      "Files created or edited",
      "Tasks completed",
    ]);
  });

  it("includes files when they have a value, even when people and projects could fill the card", () => {
    // The reported bug: people, new collaborators, projects, meetings, mail and chat used to fill all six slots.
    const r = cloneRich();
    r.metrics = r.metrics.filter((m) => m.id !== "tasks.completed" && m.id !== "channel.posts");
    const stats = buildSummaryStats(r);
    expect(stats.map((s) => s.label)).toEqual([
      "People you worked with",
      "New collaborators",
      "Hours of scheduled meetings",
      "Emails sent",
      "Chat messages sent",
      "Files created or edited",
    ]);
    expect(stats.find((s) => s.label === "Files created or edited")?.value).toBe("386+");
  });

  it("gives a source a second stat only once every other source has had one", () => {
    const r = cloneRich();
    r.metrics = r.metrics.filter((m) => ["collaborators.total", "collaborators.new", "files.touched"].includes(m.id));
    const labels = buildSummaryStats(r).map((s) => s.label);
    expect(labels).toEqual(["People you worked with", "New collaborators", "Projects", "Files created or edited"]);
    const noFiles = cloneRich();
    noFiles.metrics = noFiles.metrics.map((m) => (m.id === "files.touched" ? { ...m, value: 0 } : m));
    expect(buildSummaryStats(noFiles).map((s) => s.label)).not.toContain("Files created or edited");
  });
});

describe("planShareOptions", () => {
  it("offers only shareable slides and pre-selects nothing that names colleagues", () => {
    const slides = planSlides(richReport);
    const options = planShareOptions(slides);
    const byScene = (scene: SceneKind) => {
      const s = slides.find((x) => x.scene === scene)!;
      return options.find((o) => o.slideId === s.id);
    };
    expect(byScene("intro")).toBeUndefined();
    expect(byScene("share")).toBeUndefined();
    expect(byScene("recognition")).toBeUndefined(); // quotes colleagues
    expect(byScene("summary")?.defaultSelected).toBe(true);
    expect(byScene("defining-achievement")?.defaultSelected).toBe(true);
    for (const scene of ["circle", "connections", "new-connections"] as const) {
      expect(byScene(scene)?.defaultSelected).toBe(false);
    }
  });

  it("respects shareable: false", () => {
    const slides = planSlides(sparseReport).map((s): WrappedSlide => (s.scene === "summary" ? { ...s, shareable: false } : s));
    expect(planShareOptions(slides).some((o) => o.label === "Summary card")).toBe(false);
  });
});

describe("palettes", () => {
  it("never repeats adjacent palettes and keeps ember/mono for the defining moment", () => {
    const scenes: SceneKind[] = ["intro", "year-in-motion", "themes", "defining-achievement", "summary", "share"];
    for (let i = 0; i < 50; i++) {
      const sig = signaturePalette(`theme-${i}`);
      const p = assignPalettes(scenes, `seed-${i}`, sig);
      for (let k = 1; k < p.length; k++) expect(p[k]).not.toBe(p[k - 1]);
      expect(["ember", "mono"]).toContain(p[3]);
      expect(p[4]).toBe(sig);
      for (const k of [0, 1, 2, 5]) expect(["ember", "mono"]).not.toContain(p[k]);
    }
  });

  it("derives the summary's signature palette from the top theme", () => {
    expect(signaturePalette("Cloud migration")).toBe(signaturePalette("cloud migration"));
    const slides = planSlides(richReport);
    expect(slides.find((s) => s.scene === "summary")!.palette).toBe(signaturePalette("Cloud migration"));
  });

  it("depends on the report and period", () => {
    const a = planSlides(richReport).map((s) => s.palette);
    const r = cloneRich();
    r.reportId = "another-report";
    const b = planSlides(r).map((s) => s.palette);
    expect(a).not.toEqual(b);
  });
});
