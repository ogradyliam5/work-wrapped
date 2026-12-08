import { describe, expect, it } from "vitest";
import { SCENE_ORDER, WrappedSlide, type SceneKind, type SlideOf } from "@workwrapped/schema";
import { cloneRich, richReport, StoryReportSchema } from "./fixtures/report.fixture";
import { withPeriod } from "./fixtures/builders";
import { cloneSparse, sparseReport } from "./fixtures/sparse.fixture";
import { HEADLINE_MAX, planSlides, type StoryReport } from "./index";

/** These tests check what each scene builder does, so they plan without the 15-scene default cap. */
const ALL_SCENES = { maxScenes: Number.POSITIVE_INFINITY };

const scenes = (slides: WrappedSlide[]) => slides.map((s) => s.scene);
const find = <K extends SceneKind>(slides: WrappedSlide[], scene: K) =>
  slides.find((s) => s.scene === scene) as SlideOf<K> | undefined;

/** Every eventId/refId referenced anywhere in slide data. */
function referencedIds(slides: WrappedSlide[]): Set<string> {
  const ids = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if ((k === "eventId" || k === "refId") && typeof x === "string") ids.add(x);
        walk(x);
      }
    }
  };
  slides.forEach((s) => walk(s.data));
  return ids;
}

const BAD_EVENTS = [
  "e-bad-planned",
  "e-bad-negated",
  "e-bad-contradicted",
  "e-bad-rejected",
  "e-bad-disputed",
  "e-bad-hidden",
  "e-bad-user-rejected",
  "e-bad-hidden-project",
  "e-bad-unverified-conf",
  "e-bad-proposed",
];

describe("fixtures", () => {
  it("validate against the shared report contract (without slides)", () => {
    expect(() => StoryReportSchema.parse(richReport)).not.toThrow();
    expect(() => StoryReportSchema.parse(sparseReport)).not.toThrow();
  });
});

describe("planSlides: rich report", () => {
  const slides = planSlides(richReport, ALL_SCENES);

  it("yields a 15–25 scene story that supports every scene type", () => {
    expect(slides.length).toBeGreaterThanOrEqual(15);
    expect(slides.length).toBeLessThanOrEqual(25);
    expect(scenes(slides)).toEqual(SCENE_ORDER);
  });

  it("produces slides that all validate against WrappedSlide", () => {
    for (const s of slides) {
      const r = WrappedSlide.safeParse(s);
      expect(r.success, `${s.scene}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
    }
  });

  it("numbers slides in order with unique ids", () => {
    expect(slides.map((s) => s.order)).toEqual(slides.map((_, i) => i));
    expect(new Set(slides.map((s) => s.id)).size).toBe(slides.length);
  });

  it("keeps every headline within 60 characters and every slide has copy", () => {
    for (const s of slides) {
      expect(s.headline.length, `${s.scene}: ${s.headline}`).toBeLessThanOrEqual(HEADLINE_MAX);
      expect(s.headline.trim().length).toBeGreaterThan(0);
      expect(s.kicker?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });

  it("never shows planned, negated, contradicted, rejected, disputed or hidden events", () => {
    const ids = referencedIds(slides);
    const text = JSON.stringify(slides);
    for (const bad of BAD_EVENTS) {
      expect(ids.has(bad), bad).toBe(false);
      const title = richReport.events.find((e) => e.id === bad)!.title;
      expect(text.includes(title), title).toBe(false);
    }
  });

  it("never shows hidden projects, and rolls merged projects into their target", () => {
    const text = JSON.stringify(slides);
    expect(text).not.toContain("Vendor Review");
    expect(text).not.toContain("p-vendor");
    const top = find(slides, "top-projects")!;
    expect(top.data.projects.map((p) => p.name)).not.toContain("Atlas Pilot");
    const atlas = top.data.projects.find((p) => p.id === "p-atlas")!;
    expect(atlas.share).toBeCloseTo(0.38, 5);
    const standout = find(slides, "standout-moments")!;
    expect(standout.data.moments.find((m) => m.eventId === "e-atlas-pilot")?.projectName).toBe("Project Atlas");
  });

  it("keeps 'possible' moments with their own confidence so the UI can mark them unconfirmed", () => {
    const problems = find(slides, "problems-solved")!;
    expect(problems.data.items.find((i) => i.eventId === "e-issue-login")?.confidence).toBe("possible");
    const impact = find(slides, "impact")!;
    expect(impact.data.items.find((i) => i.eventId === "e-impact-onboard")?.confidence).toBe("possible");
    const recognition = find(slides, "recognition")!;
    expect(recognition.data.items.find((i) => i.eventId === "e-recog-customer")?.confidence).toBe("possible");
    expect(problems.footnote).toMatch(/unconfirmed/i);
  });

  it("uses curated achievements for the defining moment and offers eligible alternatives", () => {
    const d = find(slides, "defining-achievement")!;
    expect(d.data.moment.eventId).toBe("e-atlas-golive");
    expect(d.data.headline).toBe("You took Project Atlas live");
    expect(d.data.story).toContain("14 regional offices");
    expect(["ember", "mono"]).toContain(d.palette);
    expect(d.data.alternatives.length).toBeGreaterThan(0);
    expect(d.data.alternatives.map((a) => a.eventId)).not.toContain("e-atlas-golive");
    for (const a of d.data.alternatives) expect(BAD_EVENTS).not.toContain(a.eventId);
    // Held back for the reveal: the defining event does not appear in earlier moment scenes.
    const standout = find(slides, "standout-moments")!;
    expect(standout.data.moments.map((m) => m.eventId)).not.toContain("e-atlas-golive");
  });

  it("never lets adjacent scenes share a palette", () => {
    for (let i = 1; i < slides.length; i++) {
      expect(slides[i]!.palette, `${slides[i - 1]!.scene} -> ${slides[i]!.scene}`).not.toBe(slides[i - 1]!.palette);
    }
  });

  it("says 'scheduled' for meetings and never claims attendance", () => {
    const m = find(slides, "meeting-marathon")!;
    expect(m.headline).toMatch(/scheduled/i);
    expect(m.footnote).toMatch(/not (a record of |proof of )?attendance/i);
    expect(JSON.stringify(slides)).not.toMatch(/\battended\b/i);
    expect(m.data.comparison.value).toBeGreaterThanOrEqual(1);
    expect(m.footnote).toMatch(/approximate/i);
  });

  it("puts metric definitions and 'at least' completeness into footnotes", () => {
    const y = find(slides, "year-in-motion")!;
    expect(y.footnote).toContain("Emails you sent, excluding drafts and automated messages.");
    expect(y.footnote).toMatch(/at least/i); // channel posts and files are lower bounds
    expect(y.headline).toMatch(/^At least /);
    expect(y.footnote).toMatch(/not a score/i);
  });

  it("records provenance and evidence for contributing facts", () => {
    const standout = find(slides, "standout-moments")!;
    expect(standout.provenance).toContain("heuristic");
    for (const m of standout.data.moments) {
      const e = richReport.events.find((x) => x.id === m.eventId)!;
      for (const id of e.evidenceIds) expect(standout.evidenceIds).toContain(id);
    }
    const top = find(slides, "top-projects")!;
    expect(top.provenance).toEqual(expect.arrayContaining(["heuristic", "user"]));
  });

  it("does not rank people: regular collaborators are shown alphabetically", () => {
    const c = find(slides, "connections")!;
    const names = c.data.people.map((p) => p.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en-IE")));
    expect(c.footnote).toMatch(/isn't a ranking/i);
  });

  it("keeps recognition quotes private (not shareable) and offers only shareable slides", () => {
    const r = find(slides, "recognition")!;
    expect(r.data.items.some((i) => i.quote)).toBe(true);
    expect(r.shareable).toBe(false);
    const share = find(slides, "share")!;
    expect(share.data.options.map((o) => o.slideId)).not.toContain(r.id);
    for (const o of share.data.options) expect(slides.some((s) => s.id === o.slideId)).toBe(true);
  });

  it("ends with summary then share, with a signature palette and real highlights", () => {
    expect(scenes(slides).slice(-2)).toEqual(["summary", "share"]);
    const s = find(slides, "summary")!;
    expect(s.data.archetype).toBe("The Builder");
    expect(s.data.definingAchievement).toBe("You took Project Atlas live");
    expect(s.data.topProjects[0]).toBe("Project Atlas");
    expect(s.data.stats.length).toBeGreaterThan(0);
    expect(s.data.stats.length).toBeLessThanOrEqual(6);
  });

  it("is deterministic", () => {
    expect(planSlides(cloneRich(), ALL_SCENES)).toEqual(slides);
    expect(JSON.stringify(planSlides(richReport, ALL_SCENES))).toBe(JSON.stringify(slides));
  });
});

describe("planSlides: sparse report (mail + calendar only)", () => {
  const slides = planSlides(sparseReport, ALL_SCENES);

  it("still yields a valid, coherent shorter story", () => {
    for (const s of slides) expect(WrappedSlide.safeParse(s).success, s.scene).toBe(true);
    expect(slides.length).toBeGreaterThanOrEqual(6);
    expect(slides.length).toBeLessThan(planSlides(richReport, ALL_SCENES).length);
    expect(slides[0]!.scene).toBe("intro");
    expect(scenes(slides).slice(-2)).toEqual(["summary", "share"]);
    // Follows SCENE_ORDER.
    const idx = scenes(slides).map((s) => SCENE_ORDER.indexOf(s));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
    for (const s of slides) expect(s.headline.length).toBeLessThanOrEqual(HEADLINE_MAX);
    for (let i = 1; i < slides.length; i++) expect(slides[i]!.palette).not.toBe(slides[i - 1]!.palette);
  });

  it("omits scenes the data cannot support instead of padding", () => {
    const got = new Set(scenes(slides));
    for (const s of ["new-connections", "themes", "recognition", "impact", "growth", "work-style", "standout-moments", "unexpected"] as const) {
      expect(got.has(s), s).toBe(false);
    }
    expect(got.has("meeting-marathon")).toBe(true);
    expect(got.has("defining-achievement")).toBe(true);
  });

  it("ignores metrics from denied sources and marks lower bounds", () => {
    const y = find(slides, "year-in-motion")!;
    expect(y.data.breakdown.map((b) => b.source).sort()).toEqual(["calendar", "mail-sent"]);
    expect(y.data.total).toBe(1204 + 286);
    const m = find(slides, "meeting-marathon")!;
    expect(`${m.headline} ${m.footnote}`).toMatch(/at least/i);
    expect(find(slides, "intro")!.footnote).toMatch(/Not included this time: Teams chats/);
  });

  it("never shows the planned go-live", () => {
    expect(referencedIds(slides).has("se-planned")).toBe(false);
    expect(JSON.stringify(slides)).not.toContain("Supplier portal go-live");
  });
});

describe("omission rules", () => {
  const has = (r: StoryReport, scene: SceneKind, opts = {}) => scenes(planSlides(r, opts)).includes(scene);

  it("drops recognition when no recognition event is at least 'likely'", () => {
    const r = cloneRich();
    for (const e of r.events) if (e.type === "recognition" || e.type === "customer-feedback") e.confidence = "possible";
    expect(has(r, "recognition")).toBe(false);
  });

  it("drops new-connections with fewer than 3 new collaborators", () => {
    const r = cloneRich();
    r.metrics = r.metrics.filter((m) => m.id !== "collaborators.new");
    let kept = 0;
    for (const c of r.collaborators) if (c.isNew && kept++ >= 2) c.isNew = false;
    expect(has(r, "new-connections")).toBe(false);
  });

  it("drops meeting-marathon when calendar coverage is unavailable or denied", () => {
    for (const status of ["unavailable", "denied"] as const) {
      const r = cloneRich();
      r.coverage = r.coverage.map((c) => (c.source === "calendar" ? { ...c, status } : c));
      const slides = planSlides(r, ALL_SCENES);
      expect(scenes(slides)).not.toContain("meeting-marathon");
      expect(find(slides, "year-in-motion")!.data.breakdown.map((b) => b.source)).not.toContain("calendar");
    }
  });

  it("drops meeting-marathon when the user turned the calendar source off", () => {
    expect(has(richReport, "meeting-marathon", { preferences: { sources: { calendar: false } } })).toBe(false);
  });

  it("drops work-style when showArchetype is false or signals are weak", () => {
    expect(has(richReport, "work-style", { preferences: { showArchetype: false } })).toBe(false);
    const s = find(planSlides(richReport, { preferences: { showArchetype: false } }), "summary")!;
    expect(s.data.archetype).toBeUndefined();
    expect(has(sparseReport, "work-style")).toBe(false);
  });

  it("drops impact when there are no quantified or business-outcome events", () => {
    const r = cloneRich();
    r.events = r.events.filter((e) => !["quantified-improvement", "business-outcome", "savings", "revenue"].includes(e.type));
    r.achievements = r.achievements.filter((a) => a.category !== "impact");
    expect(has(r, "impact")).toBe(false);
  });

  it("drops looking-ahead when showLookingAhead is false", () => {
    expect(has(richReport, "looking-ahead", { preferences: { showLookingAhead: false } })).toBe(false);
  });

  it("drops defining-achievement when nothing is at least 'likely' — unless the user chose it", () => {
    const r = cloneRich();
    for (const e of r.events) if (e.confidence === "likely" || e.confidence === "confirmed") e.confidence = "possible";
    expect(has(r, "defining-achievement")).toBe(false);

    const chosen = r.events.find((e) => e.id === "e-onboard-flow")!;
    chosen.reviewState = "accepted";
    const d = find(planSlides(r, ALL_SCENES), "defining-achievement")!;
    expect(d.data.moment.eventId).toBe("e-onboard-flow");
    expect(d.data.moment.confidence).toBe("possible");
  });

  it("drops themes with fewer than three themes and moment scenes with no eligible events", () => {
    const r = cloneRich();
    r.themes = r.themes.slice(0, 2);
    r.events = r.events.filter((e) => e.type !== "issue-resolution");
    r.achievements = r.achievements.filter((a) => a.category !== "problem-solved");
    const got = scenes(planSlides(r, ALL_SCENES));
    expect(got).not.toContain("themes");
    expect(got).not.toContain("problems-solved");
  });

  it("never pads: a report with no events, people or projects is just intro, activity, summary and share", () => {
    const r = cloneSparse();
    r.events = [];
    r.collaborators = [];
    r.projects = [];
    r.themes = [];
    r.metrics = r.metrics.filter((m) => !m.id.startsWith("collaborators") && !m.id.startsWith("activity"));
    const got = scenes(planSlides(r, ALL_SCENES));
    expect(got).toEqual(["intro", "year-in-motion", "meeting-marathon", "summary", "share"]);
  });

  it("handles an empty year gracefully: intro, summary and share only", () => {
    const r = cloneSparse();
    Object.assign(r, { metrics: [], events: [], collaborators: [], projects: [], themes: [], timeline: [], achievements: [] });
    const slides = planSlides(r, ALL_SCENES);
    expect(scenes(slides)).toEqual(["intro", "summary", "share"]);
    for (const s of slides) expect(WrappedSlide.safeParse(s).success, s.scene).toBe(true);
  });
});

describe("options and narrative", () => {
  it("respects maxScenes while keeping intro, summary and share, in scene order", () => {
    for (const max of [3, 8, 12]) {
      const slides = planSlides(richReport, { maxScenes: max });
      expect(slides.length).toBe(max);
      expect(slides[0]!.scene).toBe("intro");
      expect(scenes(slides).slice(-2)).toEqual(["summary", "share"]);
      const idx = scenes(slides).map((s) => SCENE_ORDER.indexOf(s));
      expect(idx).toEqual([...idx].sort((a, b) => a - b));
      for (let i = 1; i < slides.length; i++) expect(slides[i]!.palette).not.toBe(slides[i - 1]!.palette);
      expect(slides.map((s) => s.order)).toEqual(slides.map((_, i) => i));
    }
    expect(planSlides(richReport, { maxScenes: 1 }).length).toBe(3);
    expect(scenes(planSlides(richReport, { maxScenes: 8 }))).toContain("defining-achievement");
  });

  it("uses validated narrative texts when present", () => {
    const r = cloneRich();
    r.mode = "standard";
    r.providersApplied = ["analytics", "copilot-chat-api"];
    r.narrative = {
      intro: { text: "Niamh, this was the year Atlas came to life — and you were at the heart of it, from the first pilot in Cork to the June cutover.", provider: "copilot-chat-api", provenance: "included-ai" },
      yearSummary: { text: "A year of launches and new connections.", provider: "copilot-chat-api", provenance: "included-ai" },
      projectStories: { "p-atlas-pilot": { text: "Atlas grew from a Cork pilot into a fourteen-office platform.", provider: "copilot-chat-api", provenance: "included-ai" } },
      lookingAhead: [
        { text: "Harbour's second phase could be a great place to bring your Atlas playbook.", provider: "copilot-chat-api", provenance: "included-ai" },
        { text: "Data quality kept surfacing in autumn: worth a deeper look?", provider: "copilot-chat-api", provenance: "included-ai" },
      ],
      archetype: { id: "connector", label: "The Connector", description: "You linked teams across Contoso.", basis: ["27 new collaborators"] },
    };
    const slides = planSlides(r, ALL_SCENES);
    const intro = find(slides, "intro")!;
    expect(intro.data.tagline).toBe(r.narrative.intro!.text);
    expect(intro.provenance).toContain("included-ai");
    const big = find(slides, "biggest-project")!;
    expect(big.data.story).toBe("Atlas grew from a Cork pilot into a fourteen-office platform.");
    expect(big.provenance).toContain("included-ai");
    const ahead = find(slides, "looking-ahead")!;
    expect(ahead.data.suggestions).toEqual(r.narrative.lookingAhead.map((t) => t.text));
    const ws = find(slides, "work-style")!;
    expect(ws.data.label).toBe("The Connector");
    expect(ws.provenance).toEqual(["included-ai"]);
    expect(find(slides, "summary")!.headline).toBe("A year of launches and new connections.");
    for (const s of slides) expect(s.headline.length).toBeLessThanOrEqual(HEADLINE_MAX);
  });

  it("varies wording between users, deterministically", () => {
    const headlines = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const r = cloneRich();
      r.reportId = `rpt-${i}`;
      headlines.add(find(planSlides(r, ALL_SCENES), "intro")!.headline);
    }
    expect(headlines.size).toBeGreaterThan(1);
  });

  it("formats numbers for the user's locale", () => {
    const r = cloneRich();
    r.user.locale = "de-DE";
    const y = find(planSlides(r, ALL_SCENES), "year-in-motion")!;
    expect(`${y.headline} ${y.data.comparison}`).toMatch(/14\.865/);
  });

  it("clamps long names so headlines stay within 60 characters", () => {
    const r = cloneRich();
    r.user.firstName = "Maximiliana-Alexandrina";
    r.period.label = "January 2026 – December 2026";
    r.projects = r.projects.map((p) => (p.id === "p-atlas" ? { ...p, name: "The Extraordinarily Long Regional Platform Consolidation Programme" } : p));
    for (const s of planSlides(r, ALL_SCENES)) expect(s.headline.length, `${s.scene}: ${s.headline}`).toBeLessThanOrEqual(HEADLINE_MAX);
  });

  it("respects excluded people and keywords", () => {
    // By id, by display name and by (case-insensitive) email.
    const excludedPeople = ["c-aoife", "Tomás Ryan", "PRIYA.RAMAN@contoso.com"];
    const slides = planSlides(richReport, { preferences: { excludedPeople, excludedKeywords: ["harbour"] } });
    const text = JSON.stringify(slides);
    for (const name of ["Aoife Kelly", "Tomás Ryan", "Priya Raman", "c-aoife", "c-tomas", "c-priya"]) expect(text).not.toContain(name);
    expect(text.toLowerCase()).not.toContain("harbour");
    expect(find(slides, "circle")!.data.collaboratorCount).toBe(109);
  });
});

describe("periods that cross a year boundary", () => {
  it("draws a year-crossing period with the right year and range", () => {
    const r = withPeriod(richReport, { kind: "custom", start: "2025-11-01", end: "2026-02-28", label: "November 2025 – February 2026" });
    const slides = planSlides(r, ALL_SCENES);
    const intro = slides.find((s) => s.scene === "intro") as SlideOf<"intro">;
    const summary = slides.find((s) => s.scene === "summary") as SlideOf<"summary">;
    const tl = slides.find((s) => s.scene === "milestones-timeline") as SlideOf<"milestones-timeline"> | undefined;
    expect(intro.data.year).toBe("2026");
    expect(summary.data.year).toBe("2026");
    if (tl) expect([tl.data.start, tl.data.end]).toEqual(["2025-11-01", "2026-02-28"]);
  });
});

describe("story length", () => {
  it("caps a rich story at 15 scenes by default, keeping intro, summary and share", () => {
    const slides = planSlides(richReport);
    expect(slides.length).toBeLessThanOrEqual(15);
    const kinds = slides.map((s) => s.scene);
    for (const k of ["intro", "summary", "share"] as const) expect(kinds).toContain(k);
  });
});

describe("footnotes", () => {
  it("says that meetings are scheduled, not attended, once", () => {
    const mm = planSlides(richReport, ALL_SCENES).find((s) => s.scene === "meeting-marathon");
    expect(mm).toBeDefined();
    expect((mm!.footnote ?? "").match(/attendance/gi)?.length ?? 0).toBe(1);
  });
});

