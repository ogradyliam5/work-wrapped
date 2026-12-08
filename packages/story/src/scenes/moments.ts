import type { Evidence, TimelineEntry } from "@workwrapped/schema";
import { monthKey, monthLabel } from "@workwrapped/schema";
import type { PlanContext } from "../context";
import { chooseKicker, chooseLine, footnote, pickIndex, provenanceOf, uniqueIds } from "../copy";
import { capitalise, clampText, formatNumber, HEADLINE_MAX, joinList } from "../format";
import { compareMoments, momentTitle, toMomentItem, type Moment } from "../moments";
import type { DraftOf } from "../types";
import type { SceneEnv } from "./env";

const ONLY_COMPLETED = "Only things that actually happened are included: plans, proposals and anything you hid are left out";
const UNCONFIRMED_NOTE = "Moments marked unconfirmed rest on lighter evidence. You can confirm or hide them";

function momentsFootnote(items: Moment[], ...extra: Array<string | undefined | false>): string | undefined {
  return footnote(...extra, ONLY_COMPLETED, items.some((m) => !m.strong) && UNCONFIRMED_NOTE);
}

function momentMeta(items: Moment[]) {
  return {
    evidenceIds: uniqueIds(...items.map((m) => m.event.evidenceIds)),
    provenance: provenanceOf(items.map((m) => m.event.provenance), items.map((m) => m.achievement?.provenance)),
  };
}

const count = (ctx: PlanContext, n: number) => formatNumber(n, ctx.locale);

// ---------------------------------------------------------------------------
// standout-moments
// ---------------------------------------------------------------------------

export function standoutMoments({ ctx, plan }: SceneEnv): DraftOf<"standout-moments"> | undefined {
  const items = plan.standout;
  if (items.length < 2) return undefined;
  const n = count(ctx, items.length);
  const pw = ctx.period;
  return {
    scene: "standout-moments",
    kicker: chooseKicker(ctx.seed, "standout:k", [() => "Standout moments", () => "Highlight reel", () => "Moments that mattered"], null),
    headline: chooseLine(ctx.seed, "standout:h", [
      () => `${n} moments that stood out`,
      () => `Your highlight reel: ${n} big moments`,
      () => `The moments that made ${pw.your}`,
    ], null),
    footnote: momentsFootnote(items),
    ...momentMeta(items),
    shareable: true,
    data: { moments: items.map(toMomentItem) },
  };
}

// ---------------------------------------------------------------------------
// problems-solved
// ---------------------------------------------------------------------------

export function problemsSolved({ ctx, plan }: SceneEnv): DraftOf<"problems-solved"> | undefined {
  const items = plan.problems;
  if (!items.length) return undefined;
  const one = items.length === 1;
  const n = count(ctx, items.length);
  return {
    scene: "problems-solved",
    kicker: chooseKicker(ctx.seed, "problems:k", [() => "Problems solved", () => "Untangled", () => "Fixed it"], null),
    headline: chooseLine(ctx.seed, "problems:h", [
      () => (one ? "A knot you helped untangle" : `${n} knots you helped untangle`),
      () => "Problems met their match",
      () => (one ? "A fix worth remembering" : `${n} fixes worth remembering`),
    ], null),
    footnote: momentsFootnote(items, "Resolved issues found in your mail, chats and meetings"),
    ...momentMeta(items),
    shareable: true,
    data: { items: items.map(toMomentItem) },
  };
}

// ---------------------------------------------------------------------------
// impact
// ---------------------------------------------------------------------------

export function impact({ ctx, plan }: SceneEnv): DraftOf<"impact"> | undefined {
  const items = plan.impact;
  if (!items.length) return undefined;
  const one = items.length === 1;
  const n = count(ctx, items.length);
  return {
    scene: "impact",
    kicker: chooseKicker(ctx.seed, "impact:k", [() => "Impact", () => "What changed", () => "The difference it made"], null),
    headline: chooseLine(ctx.seed, "impact:h", [
      () => "The difference your work made",
      () => (one ? "An outcome you were part of" : `${n} outcomes you were part of`),
      () => "Results you can point to",
    ], null),
    footnote: momentsFootnote(
      items,
      "Outcomes and figures are quoted from what was written in your mail, chats and documents. Nothing is estimated or invented",
    ),
    ...momentMeta(items),
    shareable: true,
    data: {
      items: items.map((m) => {
        const q = m.event.quantities?.[0];
        const base = toMomentItem(m);
        return {
          ...base,
          title: m.event.title,
          headline: (m.achievement?.headline || q?.text || m.event.documentedOutcome || m.event.businessImpact || m.event.title).trim(),
          ...(q ? { quantity: { value: q.value, unit: q.unit, text: q.text } } : {}),
        };
      }),
    },
  };
}

// ---------------------------------------------------------------------------
// recognition
// ---------------------------------------------------------------------------

export function recognition({ ctx, plan }: SceneEnv): DraftOf<"recognition"> | undefined {
  const items = plan.recognition;
  if (!items.length) return undefined;
  const evidence = new Map<string, Evidence>(ctx.report.evidence.map((e) => [e.id, e]));
  const quoteFor = (m: Moment) =>
    m.event.evidenceIds
      .map((id) => evidence.get(id))
      .find((e) => e?.excerpt && e.accessStatus === "accessible" && e.authorRelationship !== "authored")?.excerpt;
  const data = items.map((m) => {
    const quote = quoteFor(m);
    return { ...toMomentItem(m), ...(quote ? { quote } : {}) };
  });
  const quotes = data.some((d) => "quote" in d && d.quote);
  const one = items.length === 1;
  const n = count(ctx, items.length);
  return {
    scene: "recognition",
    kicker: chooseKicker(ctx.seed, "recognition:k", [() => "Recognition", () => "Shout-outs", () => "Kind words"], null),
    headline: chooseLine(ctx.seed, "recognition:h", [
      () => "People noticed, and said so",
      () => (one ? "A shout-out worth keeping" : `${n} shout-outs worth keeping`),
      () => "Credit where it's due",
    ], null),
    footnote: momentsFootnote(
      items,
      "Recognition comes from messages and feedback you received",
      quotes && "Quotes are short excerpts you can open in context; this card stays private because it quotes colleagues",
    ),
    ...momentMeta(items),
    // Quoting colleagues' words is fine in your own view, but not on a share card.
    shareable: !quotes,
    data: { items: data },
  };
}

// ---------------------------------------------------------------------------
// growth
// ---------------------------------------------------------------------------

export function growth({ ctx, plan }: SceneEnv): DraftOf<"growth"> | undefined {
  const items = plan.growth;
  if (!items.length) return undefined;
  const one = items.length === 1;
  const n = count(ctx, items.length);
  return {
    scene: "growth",
    kicker: chooseKicker(ctx.seed, "growth:k", [() => "Growth", () => "Levelling up", () => "New chapters"], null),
    headline: chooseLine(ctx.seed, "growth:h", [
      () => `You grew ${ctx.period.during}, too`,
      () => "New skills, new chapters",
      () => (one ? "A step forward worth marking" : `${n} steps forward`),
    ], null),
    footnote: momentsFootnote(items, "Certifications, training and new responsibilities found in your mail, chats and meetings"),
    ...momentMeta(items),
    shareable: true,
    data: { items: items.map(toMomentItem) },
  };
}

// ---------------------------------------------------------------------------
// unexpected
// ---------------------------------------------------------------------------

/** Quietest months of the period by project activity (a proxy when no rhythm metric exists). */
function quietMonths(ctx: PlanContext): Set<string> {
  const monthly = ctx.metric("activityByMonth")?.metric.breakdown;
  const values = ctx.periodMonths.map((m) => ({
    m,
    v: monthly?.[m] ?? ctx.projects.reduce((a, p) => a + (p.activityByMonth[m] ?? 0), 0),
  }));
  return new Set(values.sort((a, b) => a.v - b.v || (a.m < b.m ? -1 : 1)).slice(0, 3).map((x) => x.m));
}

export function unexpected({ ctx, plan }: SceneEnv): DraftOf<"unexpected"> | undefined {
  const m = plan.unexpected;
  if (!m) return undefined;
  const tz = ctx.report.user.timeZone || ctx.report.period.timeZone;
  const month = monthKey(m.event.date, tz);
  const reasons: string[] = [];
  if (!m.projectId) reasons.push("it sat outside all of your main projects");
  if (quietMonths(ctx).has(month)) reasons.push(`it happened in ${monthLabel(month, true)}, one of your quieter months`);
  if ((m.event.scores?.uniqueness ?? 0) >= 0.75) reasons.push(`nothing else in ${ctx.period.your} looked quite like it`);
  const whyInteresting = reasons.length
    ? `${capitalise(joinList(reasons.slice(0, 2)))}.`
    : "A one-off that's easy to forget in a busy year.";

  return {
    scene: "unexpected",
    kicker: chooseKicker(ctx.seed, "unexpected:k", [() => "Plot twist", () => "The unexpected", () => "One for the scrapbook"], null),
    headline: chooseLine(ctx.seed, "unexpected:h", [
      () => "Remember this one?",
      () => "A moment you might have forgotten",
      () => "Not every highlight was planned",
    ], null),
    footnote: momentsFootnote([m], `Picked because it stands apart from the rest of ${ctx.period.your}`),
    ...momentMeta([m]),
    shareable: true,
    data: { moment: toMomentItem(m), whyInteresting },
  };
}

// ---------------------------------------------------------------------------
// milestones-timeline
// ---------------------------------------------------------------------------

const KIND_FOR_CATEGORY: Record<Moment["category"], TimelineEntry["kind"]> = {
  milestone: "milestone",
  "problem-solved": "achievement",
  impact: "achievement",
  recognition: "recognition",
  growth: "growth",
  unexpected: "achievement",
};

export function milestonesTimeline({ ctx }: SceneEnv): DraftOf<"milestones-timeline"> | undefined {
  const report = ctx.report;
  const eventIds = new Set(report.events.map((e) => e.id));
  const momentById = new Map(ctx.moments.map((m) => [m.event.id, m] as const));
  const projectIds = new Set(report.projects.map((p) => p.id));
  const collaboratorIds = new Set(report.collaborators.map((c) => c.id));
  const visiblePeople = new Set(ctx.collaborators.map((c) => c.id));
  const hiddenNames = report.projects
    .filter((p) => ctx.isHiddenProject(p.id))
    .map((p) => p.name.toLowerCase())
    .filter((n) => n.length >= 3);

  type Entry = { date: string; label: string; kind: string; refId?: string; rank: number };
  const ranked = new Map(ctx.moments.map((m, i) => [m.event.id, i] as const));

  let entries: Entry[] = [];
  for (const t of report.timeline) {
    if (ctx.hasExcludedKeyword(t.label)) continue;
    if (hiddenNames.some((n) => t.label.toLowerCase().includes(n))) continue;
    if (t.refId && eventIds.has(t.refId)) {
      // Timeline entries carry no confidence marker, so only strong, eligible moments qualify.
      const m = momentById.get(t.refId);
      if (!m || !m.strong) continue;
    } else if (t.refId && projectIds.has(t.refId)) {
      if (ctx.isHiddenProject(t.refId)) continue;
    } else if (t.refId && collaboratorIds.has(t.refId)) {
      if (!visiblePeople.has(t.refId)) continue;
    }
    entries.push({ date: t.date, label: t.label, kind: t.kind, refId: t.refId, rank: ranked.get(t.refId ?? "") ?? 1000 });
  }
  if (!report.timeline.length) {
    entries = ctx.moments
      .filter((m) => m.strong)
      .map((m, i) => ({ date: m.event.date, label: momentTitle(m), kind: KIND_FOR_CATEGORY[m.category], refId: m.event.id, rank: i }));
  }

  if (entries.length > 12) {
    entries = [...entries].sort((a, b) => a.rank - b.rank || (a.date < b.date ? -1 : 1)).slice(0, 12);
  }
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.label.localeCompare(b.label)));

  const tz = report.user.timeZone || report.period.timeZone;
  const months = [...new Set(entries.map((e) => monthKey(e.date, tz)))];
  if (entries.length < 3 || months.length < 2) return undefined;

  const n = formatNumber(entries.length, ctx.locale);
  const firstMonth = monthLabel(months[0]!, true);
  const lastMonth = monthLabel(months.at(-1)!, true);
  const refEvents = entries.map((e) => (e.refId ? momentById.get(e.refId) : undefined)).filter((m): m is Moment => !!m);

  return {
    scene: "milestones-timeline",
    kicker: chooseKicker(ctx.seed, "timeline:k", [() => "Timeline", () => "Month by month", () => `${capitalise(ctx.period.your)}, mapped`], null),
    headline: chooseLine(ctx.seed, "timeline:h", [
      () => `${capitalise(ctx.period.your)}, milestone by milestone`,
      () => `${n} milestones from ${firstMonth} to ${lastMonth}`,
      () => `How ${ctx.period.your} unfolded`,
    ], null),
    footnote: footnote("Dates are when each moment happened in your mail, chats, meetings and files", ONLY_COMPLETED),
    evidenceIds: uniqueIds(...refEvents.map((m) => m.event.evidenceIds)),
    provenance: provenanceOf("heuristic", refEvents.map((m) => m.event.provenance)),
    shareable: true,
    data: {
      entries: entries.map((e) => ({ date: e.date, label: e.label, kind: e.kind, ...(e.refId ? { refId: e.refId } : {}) })),
      start: report.period.start,
      end: report.period.end,
    },
  };
}

// ---------------------------------------------------------------------------
// defining-achievement
// ---------------------------------------------------------------------------

const CONTRIBUTION_LINE: Record<string, string | undefined> = {
  led: "You led it.",
  contributed: "You helped make it happen.",
  participated: "You were part of it.",
};

export function definingAchievement({ ctx, plan }: SceneEnv): DraftOf<"defining-achievement"> | undefined {
  const m = plan.defining;
  if (!m) return undefined;
  const tz = ctx.report.user.timeZone || ctx.report.period.timeZone;
  const monthYear = `${monthLabel(monthKey(m.event.date, tz), true)} ${monthKey(m.event.date, tz).slice(0, 4)}`;
  const title = momentTitle(m);
  const pw = ctx.period;

  let story = m.achievement?.story?.trim();
  if (!story) {
    const outcome = m.event.documentedOutcome?.trim();
    const contribution = CONTRIBUTION_LINE[m.event.contribution];
    const templates = [
      () => `${monthYear}: ${m.event.title}.`,
      () => `Of everything in ${pw.the}, this one stands out: ${m.event.title} (${monthYear}).`,
      () => `${m.event.title}. It happened in ${monthYear}, and it's the moment that defines ${pw.your}.`,
    ];
    const t = templates[pickIndex(ctx.seed, "defining:story", templates.length)]!();
    story = [t, outcome, contribution].filter(Boolean).join(" ");
  }

  const headline = title.length <= HEADLINE_MAX ? title : clampText(title, HEADLINE_MAX);
  return {
    scene: "defining-achievement",
    kicker: chooseKicker(ctx.seed, "defining:k", [
      () => "Your defining moment",
      () => "And the big one…",
      () => `If ${pw.the} had a headline`,
    ], null),
    headline,
    footnote: footnote(
      "Picked from your highest-ranked moments with strong evidence, or one you chose yourself",
      plan.alternatives.length ? "Not the one? Pick another from the alternatives" : undefined,
      !m.strong && UNCONFIRMED_NOTE,
    ),
    evidenceIds: [...m.event.evidenceIds],
    provenance: provenanceOf(m.event.provenance, m.achievement?.provenance),
    shareable: true,
    data: {
      moment: toMomentItem(m),
      headline: title,
      story,
      alternatives: [...plan.alternatives].sort(compareMoments).map((a) => ({ eventId: a.event.id, title: momentTitle(a) })),
    },
  };
}
