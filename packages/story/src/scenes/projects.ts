import { monthLabel } from "@workwrapped/schema";
import type { PlanContext, ProjectView } from "../context";
import { chooseKicker, chooseLine, footnote, pickIndex, provenanceOf, uniqueIds } from "../copy";
import { capitalise, formatNumber, formatPercent, joinList, plural } from "../format";
import { byDate, momentTitle } from "../moments";
import type { DraftOf } from "../types";
import { round, type SceneEnv } from "./env";

const INFERRED_NOTE = "Projects marked “inferred” were detected automatically. You can rename, merge or hide them";
const GROUPING_NOTE =
  "Projects are grouped from recurring email subjects, meeting series, channels, files and tasks; share is each project's portion of that grouped activity";

/** Peak month of a project within the period (earliest on ties). */
export function peakMonthOf(ctx: PlanContext, p: ProjectView): string | undefined {
  let best: string | undefined;
  let bestValue = 0;
  for (const m of ctx.periodMonths) {
    const v = p.activityByMonth[m] ?? 0;
    if (v > bestValue) {
      best = m;
      bestValue = v;
    }
  }
  return best;
}

function activeRange(ctx: PlanContext, p: ProjectView): { first?: string; last?: string } {
  const active = ctx.periodMonths.filter((m) => (p.activityByMonth[m] ?? 0) > 0);
  return { first: active[0], last: active.at(-1) };
}

// ---------------------------------------------------------------------------
// top-projects
// ---------------------------------------------------------------------------

export function topProjects({ ctx }: SceneEnv): DraftOf<"top-projects"> | undefined {
  const list = ctx.projects.filter((p) => p.share > 0 || p.totalActivity > 0).slice(0, 5);
  if (list.length < 2) return undefined;
  const top = list[0]!;
  const n = formatNumber(list.length, ctx.locale);
  const pw = ctx.period;

  const headline = chooseLine(ctx.seed, "top-projects:h", [
    () => `${capitalise(pw.your)}, told in ${n} projects`,
    () => `${n} projects shaped ${pw.your}`,
    () => `Top of the bill: ${top.name}`,
  ], null);
  const kicker = chooseKicker(ctx.seed, "top-projects:k", [() => "Your top projects", () => "What you worked on", () => "Where your work went"], null);

  return {
    scene: "top-projects",
    kicker,
    headline,
    footnote: footnote(GROUPING_NOTE, list.some((p) => p.inferred) && INFERRED_NOTE),
    evidenceIds: uniqueIds(...list.map((p) => p.evidenceIds.slice(0, 5))),
    provenance: provenanceOf(list.flatMap((p) => p.provenance)),
    shareable: true,
    data: {
      projects: list.map((p) => ({
        id: p.id,
        name: p.name,
        share: round(p.share),
        activity: p.totalActivity,
        inferred: p.inferred,
        months: p.monthsActive,
      })),
    },
  };
}

// ---------------------------------------------------------------------------
// biggest-project
// ---------------------------------------------------------------------------

export function biggestProject({ ctx, plan }: SceneEnv): DraftOf<"biggest-project"> | undefined {
  const top = ctx.projects[0];
  if (!top || top.totalActivity <= 0 || top.monthsActive < 2) return undefined;

  const peak = peakMonthOf(ctx, top);
  const peakName = peak ? monthLabel(peak, true) : "";
  const { first, last } = activeRange(ctx, top);
  const excluded = new Set(ctx.report.collaborators.map((c) => c.id).filter((id) => !ctx.collaborators.some((c) => c.id === id)));
  const collaborators = top.collaboratorIds.filter((id) => !excluded.has(id)).length;

  // Only strong, eligible moments (the milestone list has no confidence marker), and the
  // defining achievement is held back for its own reveal.
  const MILESTONE_LIKE = new Set(["milestone", "impact", "problem-solved"]);
  const milestones = ctx.moments
    .filter((m) => m.projectId === top.id && m.strong && m !== plan.defining && MILESTONE_LIKE.has(m.category))
    .sort(byDate)
    .slice(0, 4);

  const loc = ctx.locale;
  const collabPhrase = collaborators > 0 ? `${formatNumber(collaborators, loc)} ${plural(collaborators, "collaborator", "collaborators")}` : undefined;
  const months = `${formatNumber(top.monthsActive, loc)} ${plural(top.monthsActive, "month", "months")}`;
  const firstName = first ? monthLabel(first, true) : undefined;
  const lastName = last ? monthLabel(last, true) : undefined;

  let story: string;
  const storyProvenance = top.story?.provenance ?? (top.summary ? top.summaryProvenance : undefined);
  if (top.story) {
    story = top.story.text.trim();
  } else if (top.summary) {
    story = top.summary.trim();
  } else {
    const templates: Array<() => string | undefined> = [
      () => `${top.name} ran through ${months} of ${ctx.period.your} and peaked in ${peakName}${collabPhrase ? `, bringing ${collabPhrase} together` : ""}.`,
      () =>
        firstName && lastName && firstName !== lastName
          ? `From ${firstName} to ${lastName}, ${top.name} was a constant: ${months} of activity and a busy ${peakName}${collabPhrase ? `, with ${collabPhrase} along the way` : ""}.`
          : undefined,
      () => `${top.name} made up ${formatPercent(top.share, loc)} of your project activity ${ctx.period.during}, peaking in ${peakName}${collabPhrase ? ` with ${collabPhrase} involved` : ""}.`,
    ];
    const start = pickIndex(ctx.seed, "biggest-project:story", templates.length);
    story = "";
    for (let i = 0; i < templates.length && !story; i++) story = templates[(start + i) % templates.length]?.() ?? "";
    if (milestones.length) {
      story += ` Highlights included ${joinList(milestones.slice(0, 3).map((m) => `“${momentTitle(m)}”`))}.`;
    }
  }

  const headline = chooseLine(ctx.seed, "biggest-project:h", [
    () => `${top.name} was your biggest story`,
    () => `${top.name} took centre stage`,
    () => `All roads led to ${top.name}`,
  ], null);
  const kicker = chooseKicker(ctx.seed, "biggest-project:k", [() => "Your biggest project", () => "The main event", () => "Headline act"], null);

  return {
    scene: "biggest-project",
    kicker,
    headline,
    footnote: footnote(
      `Biggest means the largest share of your grouped project activity (${formatPercent(top.share, loc)})`,
      top.inferred && INFERRED_NOTE,
    ),
    evidenceIds: uniqueIds(top.evidenceIds.slice(0, 25), ...milestones.map((m) => m.event.evidenceIds)),
    provenance: provenanceOf(top.provenance, storyProvenance, milestones.map((m) => m.event.provenance)),
    shareable: true,
    data: {
      project: { id: top.id, name: top.name },
      story,
      monthsActive: top.monthsActive,
      peakMonth: peakName,
      collaborators,
      milestones: milestones.map((m) => ({ date: m.event.date, title: momentTitle(m) })),
      keywords: top.keywords.slice(0, 6),
    },
  };
}

// ---------------------------------------------------------------------------
// project-journey
// ---------------------------------------------------------------------------

export function projectJourney({ ctx }: SceneEnv): DraftOf<"project-journey"> | undefined {
  const series = ctx.projects.filter((p) => p.totalActivity > 0).slice(0, 4);
  if (series.length < 2) return undefined;
  const months = ctx.periodMonths;
  const active = months.filter((m) => series.some((p) => (p.activityByMonth[m] ?? 0) > 0));
  if (active.length < 3) return undefined;

  const peaks = series
    .map((p) => ({ p, peak: peakMonthOf(ctx, p) }))
    .filter((x): x is { p: ProjectView; peak: string } => !!x.peak)
    .sort((a, b) => (a.peak < b.peak ? -1 : a.peak > b.peak ? 1 : 0));
  const early = peaks[0];
  const late = peaks.at(-1);

  const headline = chooseLine(ctx.seed, "project-journey:h", [
    () => "How your projects rose and fell",
    () => `${capitalise(ctx.period.your)}, project by project`,
    () => (early && late && early.p !== late.p && early.peak !== late.peak ? `From ${early.p.name} to ${late.p.name}` : undefined),
  ], null);
  const kicker = chooseKicker(ctx.seed, "project-journey:k", [() => "Project journey", () => `How the ${ctx.period.span} unfolded`, () => "Ebb and flow"], null);

  return {
    scene: "project-journey",
    kicker,
    headline,
    footnote: footnote("Monthly activity grouped into each project: emails, meetings, chats, files and tasks", series.some((p) => p.inferred) && INFERRED_NOTE),
    evidenceIds: [],
    provenance: provenanceOf(series.flatMap((p) => p.provenance)),
    shareable: true,
    data: {
      months,
      series: series.map((p) => ({ projectId: p.id, name: p.name, values: months.map((m) => p.activityByMonth[m] ?? 0) })),
    },
  };
}

// ---------------------------------------------------------------------------
// themes
// ---------------------------------------------------------------------------

export function themes({ ctx }: SceneEnv): DraftOf<"themes"> | undefined {
  const list = ctx.themes.slice(0, 6);
  if (list.length < 3) return undefined;
  const top = list[0]!;
  const rising = list.find((t) => t.trend === "rising");
  const n = formatNumber(list.length, ctx.locale);

  const headline = chooseLine(ctx.seed, "themes:h", [
    () => `${capitalise(ctx.period.your)} in ${n} themes`,
    () => `${top.label} was the thread running through it`,
    () => `What ${ctx.period.your} was really about`,
    () => (rising ? `${rising.label} was on the rise` : undefined),
  ], null);
  const kicker = chooseKicker(ctx.seed, "themes:k", [() => "Your themes", () => "What it was all about", () => "In a few words"], null);

  return {
    scene: "themes",
    kicker,
    headline,
    footnote: footnote(
      `Themes are recurring topics found in subjects and titles; weight is each theme's share of that activity, and the trend shows how it moved over the ${ctx.period.span}`,
    ),
    evidenceIds: [],
    provenance: provenanceOf(list.map((t) => t.provenance)),
    shareable: true,
    data: { themes: list.map((t) => ({ id: t.id, label: t.label, weight: round(t.weight), trend: t.trend })) },
  };
}
