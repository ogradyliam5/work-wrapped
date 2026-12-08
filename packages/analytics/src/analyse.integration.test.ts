import { beforeAll, describe, expect, it } from "vitest";
import { WrappedReport, WrappedSlide, localDateKey, type Dataset, type EventCandidate } from "@workwrapped/schema";
import { CAST, DEMO_GROUND_TRUTH, DEMO_SCRIPTED, generateDemoDataset, type ScriptedMessage } from "@workwrapped/demo-data";
import { analyse } from "./analyse";
import { clipIntervals } from "./intervals";
import { discoverProjects } from "./projects";

/** Plausible event types per ground-truth event (the expected type first). */
const PLAUSIBLE: Record<string, string[]> = {
  "atlas-decision": ["decision", "approval"],
  hackathon: ["recognition"],
  "rfp-award": ["contract-award"],
  "atlas-golive": ["go-live", "launch", "deployment"],
  "guild-lead": ["new-responsibility", "promotion"],
  "atlas-feedback": ["quantified-improvement", "customer-feedback"],
  sev1: ["issue-resolution"],
  training: ["training"],
  "dpm-decision": ["decision", "approval"],
  cert: ["certification"],
  "dpm-complete": ["completion", "savings"],
  "cop-launch": ["launch", "go-live", "deployment"],
  "cop-recognition": ["recognition", "approval"],
};

let ds: Dataset;
let report: WrappedReport;
let elapsedMs = 0;

function recordIdFor(s: ScriptedMessage): string | undefined {
  const year = ds.period.start.slice(0, 4);
  const date = `${year}-${s.date}`;
  const tz = ds.user.timeZone;
  if (s.channel === "mail-sent" || s.channel === "mail-received")
    return ds.mail.find((m) => m.subject === s.subject && (m.bodyPreview ?? "") === s.text && localDateKey(m.sentAt, tz) === date)?.id;
  if (s.channel === "chat") return ds.chats.find((c) => c.text === s.text && localDateKey(c.sentAt, tz) === date)?.id;
  if (s.channel === "channel") return ds.channelMessages.find((c) => c.text === s.text && localDateKey(c.sentAt, tz) === date)?.id;
  return undefined;
}

function eventFor(recordId: string | undefined): EventCandidate | undefined {
  if (!recordId) return undefined;
  const evIds = new Set(report.evidence.filter((e) => e.sourceId === recordId).map((e) => e.id));
  return report.events.find((e) => e.evidenceIds.some((id) => evIds.has(id)));
}

beforeAll(() => {
  ds = generateDemoDataset();
  const t0 = performance.now();
  report = analyse(ds);
  elapsedMs = performance.now() - t0;
});

describe("analyse() on the synthetic demo year", () => {
  it("produces a schema-valid report quickly", () => {
    expect(() => WrappedReport.parse(report)).not.toThrow();
    expect(elapsedMs).toBeLessThan(2000);
    console.info(`[analytics] full demo year analysed in ${Math.round(elapsedMs)} ms (${report.funnel.rawRecords} records)`);
  });

  it("is deterministic", () => {
    expect(JSON.stringify(analyse(ds))).toBe(JSON.stringify(report));
  });

  it("plans a full story of up to 15 valid slides via @workwrapped/story", () => {
    expect(report.slides.length).toBeGreaterThanOrEqual(12);
    expect(report.slides.length).toBeLessThanOrEqual(15);
    for (const s of report.slides) expect(() => WrappedSlide.parse(s)).not.toThrow();
  });

  it("emits the canonical metric ids the story planner reads", () => {
    const ids = new Set(report.metrics.map((m) => m.id));
    for (const id of [
      "mail.sent",
      "chat.sent",
      "channel.posts",
      "meetings.count",
      "meetings.hours",
      "meetings.recurringSeries",
      "meetings.organised",
      "files.touched",
      "tasks.completed",
      "collaborators.total",
      "collaborators.new",
      "activity.byMonth",
      "activity.byWeekday",
    ])
      expect(ids.has(id), id).toBe(true);
    expect(report.metrics.find((m) => m.id === "files.touched")?.completeness).toBe("lower-bound");
    expect(Object.keys(report.metrics.find((m) => m.id === "activity.byMonth")!.breakdown!)[0]).toMatch(/^\d{4}-\d{2}$/);
    for (const m of report.metrics) expect(m.sources.length).toBeGreaterThan(0);
  });

  describe("ground truth", () => {
    it("detects every planted achievement as ONE completed candidate of a plausible type, and reports precision/recall", () => {
      const detected: string[] = [];
      const highlighted: string[] = [];
      const gtEventIds = new Set<string>();
      for (const gt of DEMO_GROUND_TRUTH.achievements) {
        const msgs = DEMO_SCRIPTED.filter((s) => s.eventKey === gt.eventKey);
        expect(msgs.length).toBe(gt.supportingMessages);
        const events = new Set(msgs.map((s) => eventFor(recordIdFor(s))?.id));
        expect(events.size, `${gt.eventKey}: all supporting messages merge into one event`).toBe(1);
        const e = eventFor(recordIdFor(msgs[0]!));
        expect(e, gt.eventKey).toBeDefined();
        expect(e!.assertion, gt.eventKey).toBe("completed");
        expect(PLAUSIBLE[gt.eventKey], gt.eventKey).toContain(e!.type);
        expect(e!.month.slice(5), gt.eventKey).toBe(gt.month);
        expect(["confirmed", "likely"]).toContain(e!.confidence);
        detected.push(gt.eventKey);
        gtEventIds.add(e!.id);
        if (report.achievements.some((a) => a.eventId === e!.id)) highlighted.push(gt.eventKey);
      }
      const total = DEMO_GROUND_TRUTH.achievements.length;
      const highlights = report.achievements.map((a) => a.eventId);
      const truePositives = highlights.filter((id) => gtEventIds.has(id)).length;
      const strongCompleted = report.events.filter((e) => e.assertion === "completed" && (e.confidence === "confirmed" || e.confidence === "likely"));
      const candidatePrecision = strongCompleted.filter((e) => gtEventIds.has(e.id)).length / strongCompleted.length;
      const stats = {
        candidateRecall: detected.length / total,
        highlightRecall: highlighted.length / total,
        highlightPrecision: truePositives / highlights.length,
        candidatePrecision,
      };
      console.info("[analytics] ground truth", JSON.stringify(stats));
      expect(stats.candidateRecall).toBe(1);
      expect(stats.highlightRecall).toBe(1);
      expect(stats.highlightPrecision).toBeGreaterThanOrEqual(0.9);
      expect(stats.candidatePrecision).toBeGreaterThanOrEqual(0.9);
    });

    it("never turns a trap into a completed highlight or a story moment", () => {
      const highlightIds = new Set(report.achievements.map((a) => a.eventId));
      const slideEventIds = new Set(
        report.slides.flatMap((s) => {
          const d = s.data as Record<string, unknown>;
          const items = [...((d.moments as Array<{ eventId: string }>) ?? []), ...((d.items as Array<{ eventId: string }>) ?? [])];
          const single = (d.moment as { eventId: string } | undefined)?.eventId;
          return [...items.map((i) => i.eventId), ...(single ? [single] : [])];
        }),
      );
      for (const trap of DEMO_GROUND_TRUTH.traps) {
        const s = DEMO_SCRIPTED.find((x) => x.key === trap.key)!;
        const e = eventFor(recordIdFor(s));
        if (!e) continue; // not extracted at all is also correct
        expect(highlightIds.has(e.id), trap.key).toBe(false);
        expect(slideEventIds.has(e.id), trap.key).toBe(false);
        if (trap.truth === "not-personal-trap") {
          expect(e.contribution).toBe("mentioned");
          expect(e.confidence).toBe("unverified");
        } else expect(e.assertion, trap.key).not.toBe("completed");
      }
    });

    it("keeps the quiet-August Sev 1 resolution in the highlights", () => {
      const sev1 = eventFor(recordIdFor(DEMO_SCRIPTED.find((s) => s.key === "sev1")!))!;
      expect(report.achievements.some((a) => a.eventId === sev1.id)).toBe(true);
      const byMonth = report.metrics.find((m) => m.id === "activity.byMonth")!.breakdown!;
      const aug = byMonth["2026-08"]!;
      expect(Object.values(byMonth).filter((v) => v < aug).length).toBeLessThanOrEqual(1); // August is (one of) the quietest months
    });

    it("discovers the four planted projects as distinct, sensibly named clusters; chatter never becomes a project", () => {
      const names = report.projects.map((p) => p.name);
      for (const expected of DEMO_GROUND_TRUTH.projects) expect(names, expected).toContain(expected);
      const planted = report.projects.filter((p) => DEMO_GROUND_TRUTH.projects.includes(p.name));
      expect(new Set(planted.map((p) => p.id)).size).toBe(4);
      const chatter = ["Quick question", "Friday catch-up", "Lunch & learn slides", "Coffee next week?", "Expense approval", "Notes from today", "Can you review this?"];
      const { assignment } = discoverProjects(ds);
      const chatterMail = ds.mail.filter((m) => chatter.some((c) => m.subject.replace(/^RE:\s*/i, "") === c));
      expect(chatterMail.length).toBeGreaterThan(100);
      expect(chatterMail.filter((m) => assignment.has(m.id))).toEqual([]);
      for (const p of report.projects) {
        expect(chatter.map((c) => c.toLowerCase())).not.toContain(p.name.toLowerCase());
        expect(p.keywords.some((k) => ["quick", "question", "coffee", "lunch", "expense"].includes(k))).toBe(false);
      }
      const atlas = report.projects.find((p) => p.name === "Project Atlas")!;
      expect(atlas.codes).toContain("ATLAS");
      expect(Object.keys(report.projects.find((p) => p.name === "Copilot Pilot")!.activityByMonth)[0]).toBe("2026-07");
    });

    it("excludes bots and distribution lists from collaborators", () => {
      const emails = new Set(report.collaborators.map((c) => c.email));
      for (const e of [...DEMO_GROUND_TRUTH.bots, ...DEMO_GROUND_TRUTH.distributionLists]) expect(emails.has(e), e).toBe(false);
      expect(report.collaborators.some((c) => c.email === "anna.schmidt@fabrikam.com" && c.isExternal)).toBe(true);
    });

    it("finds the Copilot pilot crew (and only genuinely new people) as new collaborators", () => {
      const byKey = new Map(CAST.map((m) => [m.key, m.email] as const));
      for (const key of DEMO_GROUND_TRUTH.newCollaboratorKeys) {
        const c = report.collaborators.find((x) => x.email === byKey.get(key));
        expect(c, key).toBeDefined();
        expect(c!.isNew, key).toBe(true);
        expect(c!.firstInteraction >= `${ds.period.start.slice(0, 4)}-07-01`, key).toBe(true);
      }
      // People first met mid-year through the March RFP (Northwind) are new too; long-standing colleagues are not.
      const newEmails = report.collaborators.filter((c) => c.isNew).map((c) => c.email).sort();
      const expected = [...DEMO_GROUND_TRUTH.newCollaboratorKeys.map((k) => byKey.get(k)), "mei.lin@northwindtraders.com", "tom.baker@northwindtraders.com"].sort();
      expect(newEmails).toEqual(expected);
      expect(report.metrics.find((m) => m.id === "collaborators.new")?.value).toBe(expected.length);
      expect(report.slides.some((s) => s.scene === "new-connections")).toBe(true);
    });

    it("flags the planted weak-evidence scenarios as research candidates without confirming them or displacing highlights", () => {
      const planted = DEMO_GROUND_TRUTH.researchCandidates;
      expect(planted.length).toBeGreaterThanOrEqual(3);
      const highlightIds = new Set(report.achievements.map((a) => a.eventId));
      for (const rc of planted) {
        const s = DEMO_SCRIPTED.find((x) => x.key === rc.key)!;
        const e = eventFor(recordIdFor(s));
        expect(e, rc.key).toBeDefined();
        expect(e!.researchCandidate, rc.key).toBe(true);
        expect(["possible", "unverified"], rc.key).toContain(e!.confidence);
        expect(e!.verification, rc.key).toBe("unverified");
        expect(e!.importance, rc.key).toBeGreaterThanOrEqual(0.5);
        expect(e!.type, rc.key).toBe(rc.expectedType);
        expect(e!.uncertainties.length, rc.key).toBeGreaterThan(0);
        expect(highlightIds.has(e!.id), rc.key).toBe(false);
      }
      expect(report.funnel.researchCandidates).toBe(report.events.filter((e) => e.researchCandidate).length);
      expect(report.funnel.researchCandidates).toBeGreaterThanOrEqual(planted.length);
      expect(report.funnel.researchCandidates).toBeLessThanOrEqual(8);
      // The nomination is not an award: its outcome is pending.
      const nomination = eventFor(recordIdFor(DEMO_SCRIPTED.find((x) => x.key === "excellence-nomination")!))!;
      expect(nomination.assertion).toBe("unknown");
      // The 13 confirmed/likely highlights are untouched.
      expect(report.achievements.length).toBe(DEMO_GROUND_TRUTH.achievements.length);
      console.info(`[analytics] research candidates: ${report.funnel.researchCandidates} (${planted.map((p) => p.key).join(", ")})`);
    });

    it("counts scheduled meeting hours without declined/cancelled/all-day events and merges overlaps", () => {
      const counted = ds.meetings.filter((m) => !m.isCancelled && !m.isAllDay && m.responseStatus !== "declined" && m.showAs !== "oof");
      const start = Date.parse(`${ds.period.start}T00:00:00Z`) - 3_600_000;
      const end = Date.parse(`${ds.period.end}T23:59:59Z`) + 3_600_000;
      // Independent check: count distinct scheduled minutes.
      const minutes = new Set<number>();
      for (const i of clipIntervals(counted.map((m) => ({ start: Date.parse(m.start), end: Date.parse(m.end) })), start, end))
        for (let t = i.start; t < i.end; t += 60_000) minutes.add(t);
      const naive = counted.reduce((s, m) => s + (Date.parse(m.end) - Date.parse(m.start)), 0) / 3_600_000;
      const hours = report.metrics.find((m) => m.id === "meetings.hours")!.value;
      expect(hours).toBeCloseTo(minutes.size / 60, 0);
      expect(hours).toBeLessThan(naive);
      expect(report.metrics.find((m) => m.id === "meetings.count")!.value).toBe(counted.length);
      const declined = ds.meetings.filter((m) => m.responseStatus === "declined" || m.isCancelled || m.isAllDay).length;
      expect(declined).toBeGreaterThan(0);
    });

    it("stays within funnel targets without padding", () => {
      expect(report.funnel.highlights).toBe(report.achievements.length);
      expect(report.funnel.highlights).toBeLessThanOrEqual(20);
      expect(report.funnel.researchCandidates).toBeLessThanOrEqual(8);
      expect(report.funnel.candidateEvents).toBeGreaterThanOrEqual(report.funnel.significantCandidates);
      expect(report.funnel.significantCandidates).toBeGreaterThanOrEqual(report.funnel.highlights);
    });
  });

  it("works in metadata-only mode and with denied sources", () => {
    const meta = generateDemoDataset({ contentAccess: "metadata-only", deniedSources: ["teams-channel", "files"] });
    const r = analyse(meta);
    expect(() => WrappedReport.parse(r)).not.toThrow();
    expect(r.evidence.every((e) => e.excerpt === undefined)).toBe(true);
    expect(r.metrics.find((m) => m.id === "files.touched")).toBeUndefined();
    const trapSubjects = new Set(DEMO_GROUND_TRUTH.traps.map((t) => t.subject));
    for (const a of r.achievements) {
      const e = r.events.find((x) => x.id === a.eventId)!;
      expect(trapSubjects.has(e.title)).toBe(false);
    }
    expect(r.projects.map((p) => p.name)).toEqual(expect.arrayContaining(DEMO_GROUND_TRUTH.projects));
  });
});
