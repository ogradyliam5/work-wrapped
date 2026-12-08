import type { SourceType, WrappedSlide } from "@workwrapped/schema";
import { chooseKicker, chooseLine, footnote, provenanceOf } from "../copy";
import { capitalise, firstSentence, fitHeadline, formatDayMonthYear, joinList } from "../format";
import { lookingAheadFromContext } from "../looking-ahead";
import { momentTitle } from "../moments";
import { planShareOptions } from "../share";
import { summaryStatsFromContext } from "../summary";
import type { DraftOf } from "../types";
import { SOURCE_NAMES, type SceneEnv } from "./env";
import { regulars } from "./people";

export const BRAND_TAGLINE = "Your work. Your impact. Your year.";

const SOURCE_ORDER: SourceType[] = ["mail-sent", "mail-received", "calendar", "teams-chat", "teams-channel", "files", "planner", "todo", "transcript"];

function coverageNote(env: SceneEnv): string | undefined {
  const { ctx } = env;
  const included: string[] = [];
  const missing: string[] = [];
  const partial: string[] = [];
  for (const s of SOURCE_ORDER) {
    const state = ctx.sourceState(s);
    const name = SOURCE_NAMES[s];
    const bucket = state === "off" ? missing : included;
    if (!bucket.includes(name)) bucket.push(name);
    if (state === "partial" && !partial.includes(name)) partial.push(name);
  }
  // Email counts as included if either direction was available.
  const missingOnly = missing.filter((m) => !included.includes(m));
  // History that starts after the period began: said once here, never as "at least" on every number.
  const late = ctx.report.coverage
    .filter((c) => c.retentionGapDetected && c.earliestRecord && ctx.sourceState(c.source) !== "off")
    .sort((a, b) => (a.earliestRecord! < b.earliestRecord! ? -1 : 1));
  const lateNames = [...new Set(late.map((c) => SOURCE_NAMES[c.source]))];
  const firstLate = late[0]?.earliestRecord;
  return footnote(
    included.length ? `Built from your ${joinList(included)}` : undefined,
    missingOnly.length ? `Not included this time: ${joinList(missingOnly)}` : undefined,
    partial.length ? `Some ${joinList(partial)} history couldn't be read, so a few figures are lower bounds` : undefined,
    firstLate
      ? `Your ${joinList(lateNames)} in this period start${lateNames.length === 1 ? "s" : ""} on ${formatDayMonthYear(firstLate, ctx.locale)} or later; if your organisation removes older items, earlier activity won't show`
      : undefined,
  );
}

// ---------------------------------------------------------------------------
// intro
// ---------------------------------------------------------------------------

export function intro(env: SceneEnv): DraftOf<"intro"> {
  const { ctx } = env;
  const first = ctx.report.user.firstName;
  const pw = ctx.period;
  const narrative = ctx.narrative(ctx.report.narrative?.intro);
  const fitted = narrative && narrative.text.trim().length <= 60 ? narrative.text.trim() : undefined;

  const headline =
    fitted ??
    chooseLine(ctx.seed, "intro:h", [
      () => `${first}, ${pw.your} is wrapped`,
      () => `Ready, ${first}? Here's ${pw.your}`,
      () => `${first}, let's unwrap ${pw.your}`,
      () => `This was ${first}'s ${pw.bare}`,
    ], null);

  // A longer AI-written intro (validated patch) becomes the subtitle; the brand line moves up.
  const longIntro = narrative && !fitted ? narrative.text.trim() : undefined;
  const kicker = longIntro
    ? BRAND_TAGLINE
    : chooseKicker(ctx.seed, "intro:k", [() => `WorkWrapped ${pw.title}`, () => `${capitalise(pw.your)}, wrapped`, () => `Press play on ${pw.your}`], null);

  return {
    scene: "intro",
    kicker,
    headline,
    footnote: coverageNote(env),
    evidenceIds: [],
    provenance: provenanceOf("deterministic", narrative?.provenance),
    shareable: true,
    data: { firstName: first, periodLabel: pw.title, tagline: longIntro ?? BRAND_TAGLINE, year: ctx.report.period.end.slice(0, 4), builtOn: ctx.report.builtOn ?? "device" },
  };
}

// ---------------------------------------------------------------------------
// work-style
// ---------------------------------------------------------------------------

export function workStyle({ ctx, archetype }: SceneEnv): DraftOf<"work-style"> | undefined {
  if (!ctx.prefs.showArchetype || !archetype) return undefined;
  const a = archetype.value;
  const pw = ctx.period;
  return {
    scene: "work-style",
    kicker: chooseKicker(ctx.seed, "work-style:k", [() => "Your work style", () => "How you worked", () => "Your working signature"], null),
    headline: chooseLine(ctx.seed, "work-style:h", [
      () => (pw.isYear ? `Your ${pw.bare} work style: ${a.label}` : `Your work style: ${a.label}`),
      () => `${capitalise(pw.during)}, you were ${a.label}`,
      () => `Work style unlocked: ${a.label}`,
    ], null),
    footnote: footnote(
      a.basis.length ? `Based only on observable work signals: ${joinList(a.basis)}` : "Based only on observable work signals",
      `A playful lens on how you worked ${pw.during}, not an assessment`,
    ),
    evidenceIds: [],
    provenance: archetype.provenance,
    shareable: true,
    data: { archetypeId: a.id, label: a.label, description: a.description, basis: [...a.basis] },
  };
}

// ---------------------------------------------------------------------------
// looking-ahead
// ---------------------------------------------------------------------------

export function lookingAheadScene({ ctx }: SceneEnv): DraftOf<"looking-ahead"> | undefined {
  if (!ctx.prefs.showLookingAhead) return undefined;
  const fromNarrative = (ctx.report.narrative?.lookingAhead ?? []).filter((t) => t.text.trim().length > 0);
  let suggestions = fromNarrative.slice(0, 4).map((t) => t.text.trim());
  const usedTemplates = suggestions.length < 2;
  if (usedTemplates) {
    const target = fromNarrative.length ? 2 : 4;
    for (const s of lookingAheadFromContext(ctx)) {
      if (suggestions.length >= target) break;
      if (!suggestions.includes(s)) suggestions.push(s);
    }
  }
  suggestions = suggestions.slice(0, 4);
  if (suggestions.length < 2) return undefined;
  const pw = ctx.period;
  const next = pw.next;

  return {
    scene: "looking-ahead",
    kicker: chooseKicker(ctx.seed, "ahead:k", [() => "Looking ahead", () => "What's next?", () => (pw.isYear ? "Next year's sketchbook" : "A sketchbook for what's next")], null),
    headline: chooseLine(ctx.seed, "ahead:h", [
      () => `A few sparks to carry into ${next}`,
      () => (pw.isYear ? "Ideas for the year ahead" : "Ideas for what comes next"),
      () => `Where could ${next} take you?`,
    ], null),
    footnote: footnote(
      `Prompted by patterns in ${pw.your}, such as rising themes and momentum towards the end`,
      "Invitations to reflect, not targets",
    ),
    evidenceIds: [],
    provenance: provenanceOf(usedTemplates ? "heuristic" : undefined, fromNarrative.map((t) => t.provenance)),
    shareable: true,
    data: { suggestions },
  };
}

// ---------------------------------------------------------------------------
// summary
// ---------------------------------------------------------------------------

export function summary(env: SceneEnv): DraftOf<"summary"> {
  const { ctx, plan, archetype } = env;
  const first = ctx.report.user.firstName;
  const pw = ctx.period;
  const yearSummary = ctx.narrative(ctx.report.narrative?.yearSummary);
  const fitted = fitHeadline(yearSummary?.text);

  const headline =
    fitted ??
    chooseLine(ctx.seed, "summary:h", [
      () => `That was ${pw.your}, ${first}`,
      () => `${first}'s ${pw.bare}, wrapped`,
      () => (pw.isYear ? `What a year, ${first}` : `What a stretch, ${first}`),
    ], null);
  // Contract gap: there is no body field on the summary slide. A short AI year summary
  // that doesn't fit the headline is surfaced as the kicker (first sentence only).
  const summarySentence = yearSummary && !fitted ? firstSentence(yearSummary.text) : undefined;
  const kicker =
    summarySentence && summarySentence.length <= 140
      ? summarySentence
      : chooseKicker(ctx.seed, "summary:k", [() => `${pw.title}, wrapped`, () => "That's a wrap", () => `${capitalise(pw.your)} in one frame`], null);

  const stats = summaryStatsFromContext(ctx);
  const projects = ctx.projects.slice(0, 3);
  const themes = ctx.themes.slice(0, 3);
  const people = regulars(ctx, 3);
  const metricProvenance = (["collaboratorsTotal", "meetingHours", "mailSent", "chatSent"] as const)
    .map((k) => ctx.metric(k)?.metric.provenance);

  return {
    scene: "summary",
    kicker,
    headline,
    footnote: footnote(
      stats.some((s) => s.value.endsWith("+")) && "Figures with a + are lower bounds",
      people.length ? "Collaborators are listed alphabetically" : undefined,
    ),
    evidenceIds: plan.defining ? [...plan.defining.event.evidenceIds] : [],
    provenance: provenanceOf(
      metricProvenance,
      projects.flatMap((p) => p.provenance),
      themes.map((t) => t.provenance),
      archetype?.provenance,
      plan.defining?.event.provenance,
      yearSummary?.provenance,
    ),
    shareable: true,
    data: {
      firstName: first,
      periodLabel: pw.title,
      year: ctx.report.period.end.slice(0, 4),
      stats,
      topProjects: projects.map((p) => p.name),
      topThemes: themes.map((t) => t.label),
      topCollaborators: people.map((c) => c.displayName),
      ...(archetype ? { archetype: archetype.value.label } : {}),
      ...(plan.defining ? { definingAchievement: momentTitle(plan.defining) } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// share
// ---------------------------------------------------------------------------

export function share(env: SceneEnv, slides: readonly WrappedSlide[]): DraftOf<"share"> {
  const { ctx } = env;
  return {
    scene: "share",
    kicker: chooseKicker(ctx.seed, "share:k", [() => (ctx.period.isYear ? "Share your year" : "Share your story"), () => "Pass it on", () => "Your call"], null),
    headline: chooseLine(ctx.seed, "share:h", [
      () => "Pick the moments you want to share",
      () => "Your story, your call: choose what to share",
      () => "Share the highlights you choose",
    ], null),
    footnote: footnote(
      "Nothing is shared unless you choose it",
      "Shared cards never include evidence links or message excerpts",
    ),
    evidenceIds: [],
    provenance: ["deterministic"],
    shareable: false,
    data: { options: planShareOptions(slides) },
  };
}
