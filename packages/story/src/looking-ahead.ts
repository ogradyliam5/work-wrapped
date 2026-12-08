import { buildContext, type PlanContext } from "./context";
import { pickIndex } from "./copy";
import { formatNumber } from "./format";
import type { PeriodWords } from "./period";
import type { ReportInput } from "./types";

type Template<T> = (x: T, next: string, w: PeriodWords) => string;

const RISING: Template<string>[] = [
  (t, next, w) => `${t} gathered pace as the ${w.span} went on. Could it be a thread worth following into ${next}?`,
  (t) => `${t} kept coming up more and more. What might you explore there next?`,
  (t, next) => `${t} was on the rise throughout. Is there a question there you'd like to dig into in ${next}?`,
];

const MOMENTUM: Template<string>[] = [
  (p, _n, w) => `${p} was picking up speed as the ${w.span} closed. What would a great next chapter look like?`,
  (p) => `${p} had real momentum in the final months. What would you love it to achieve next?`,
  (p, next, w) => `${p} finished the ${w.span} strongly. Where could it go in ${next}?`,
];

const NEW_PEOPLE: Template<string>[] = [
  (n, _n, w) => `You started working with ${n} new people ${w.during}. Which of those new connections might be worth building on?`,
  (n) => `${n} new collaborators joined your working world. Who might you like to work with more closely?`,
  (n, next) => `With ${n} new names in your circle, which conversations could you pick up again in ${next}?`,
];

const STEADY: Template<string>[] = [
  (t, _n, w) => `${t} ran through the whole ${w.span}. Is there something there you'd like to go deeper on?`,
  (t, next, w) => `${t} was a constant companion ${w.during}. What would mastering it look like in ${next}?`,
];

const REFLECT: Template<string>[] = [
  (p, next) => `Looking back at ${p}, what's one thing you'd carry into ${next}?`,
  (p, _n, w) => `${p} was the biggest story of ${w.your}. What did it teach you that you'd like to keep?`,
];

const GROWTH: Template<string>[] = [
  (t, _n, w) => `One of your steps forward ${w.during}: “${t}”. How might you build on it?`,
  (t, next, w) => `“${t}” was part of ${w.your}. What's the next skill you'd enjoy picking up in ${next}?`,
];

/** Share of a project's activity that fell in the last three months of the period. */
function lateShare(byMonth: Record<string, number>, lastMonths: string[]): { late: number; share: number } {
  const total = Object.values(byMonth).reduce((a, b) => a + b, 0);
  const late = lastMonths.reduce((a, m) => a + (byMonth[m] ?? 0), 0);
  return { late, share: total > 0 ? late / total : 0 };
}

export function lookingAheadFromContext(ctx: PlanContext, max = 4): string[] {
  const out: string[] = [];
  const next = ctx.period.next;
  const pick = <T,>(slot: string, list: Template<T>[], x: T, offset = 0) =>
    list[(pickIndex(ctx.seed, `ahead:${slot}`, list.length) + offset) % list.length]!(x, next, ctx.period);

  // 1. Rising themes
  const rising = ctx.themes.filter((t) => t.trend === "rising");
  if (rising[0]) out.push(pick("rising", RISING, rising[0].label));

  // 2. Projects with momentum in the final quarter of the period
  const lastMonths = ctx.periodMonths.slice(-3);
  const momentum = ctx.projects
    .map((p) => ({ p, ...lateShare(p.activityByMonth, lastMonths) }))
    .filter((x) => x.late > 0 && x.share >= 0.35)
    .sort((a, b) => b.late - a.late || (a.p.id < b.p.id ? -1 : 1));
  if (momentum[0]) out.push(pick("momentum", MOMENTUM, momentum[0].p.name));

  // 3. New collaborators
  const newCount = Math.max(
    0,
    (ctx.metric("collaboratorsNew")?.value ?? ctx.collaborators.filter((c) => c.isNew).length) - ctx.excludedCollaborators.new,
  );
  if (newCount >= 3) out.push(pick("people", NEW_PEOPLE, formatNumber(newCount, ctx.locale)));

  // 4. A second rising theme, a steady top theme, or a growth moment
  if (rising[1]) out.push(pick("rising", RISING, rising[1].label, 1));
  const steady = ctx.themes.find((t) => t.trend === "steady");
  if (steady) out.push(pick("steady", STEADY, steady.label));
  const growth = ctx.moments.find((m) => m.category === "growth" && m.strong);
  if (growth) out.push(pick("growth", GROWTH, growth.event.title));
  const biggest = ctx.projects[0];
  if (biggest && biggest.monthsActive >= 2) out.push(pick("reflect", REFLECT, biggest.name));

  return [...new Set(out)].slice(0, max);
}

/**
 * Two to four gentle, reflective suggestions grounded in the period's data (rising themes,
 * projects with late-year momentum, new collaborators). Phrased as invitations, never as
 * judgements. Returns fewer than two only when the data cannot support more.
 */
export function lookingAhead(report: ReportInput): string[] {
  return lookingAheadFromContext(buildContext(report));
}
