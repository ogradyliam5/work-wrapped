import type { SourceType } from "@workwrapped/schema";
import { monthLabel, WEEKDAY_NAMES } from "@workwrapped/schema";
import type { MetricView, PlanContext } from "../context";
import {
  chooseKicker,
  chooseLine,
  completenessNote,
  footnote,
  pickIndex,
  provenanceOf,
  qualifiedNumber,
  qualify,
  SCALE_NOT_SCORE,
} from "../copy";
import { capitalise, formatHours, formatNumber, joinList, roundForDisplay } from "../format";
import type { StoryMetricKey } from "../metrics";
import type { DraftOf } from "../types";
import type { SceneEnv } from "./env";

// ---------------------------------------------------------------------------
// year-in-motion
// ---------------------------------------------------------------------------

/** The activity counts that make up "your year in motion". Received mail is deliberately excluded. */
export const MOTION_PARTS: ReadonlyArray<{ key: StoryMetricKey; label: string; noun: string; source: SourceType }> = [
  { key: "mailSent", label: "Emails sent", noun: "emails", source: "mail-sent" },
  { key: "chatSent", label: "Chat messages sent", noun: "chats", source: "teams-chat" },
  { key: "meetingCount", label: "Meetings on your calendar", noun: "meetings", source: "calendar" },
  { key: "channelPosts", label: "Channel posts", noun: "channel posts", source: "teams-channel" },
  { key: "filesTouched", label: "Files created or edited", noun: "files", source: "files" },
  { key: "tasksCompleted", label: "Tasks completed", noun: "tasks", source: "planner" },
];

export function motionParts(ctx: PlanContext) {
  return MOTION_PARTS.map((p) => ({ ...p, view: ctx.metric(p.key) }))
    .filter((p): p is (typeof p & { view: MetricView }) => !!p.view && p.view.value > 0);
}

function weekdaysBetween(start: string, end: string): number {
  const [y1, m1, d1] = start.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = end.split("-").map(Number) as [number, number, number];
  let t = Date.UTC(y1, m1 - 1, d1);
  const last = Date.UTC(y2, m2 - 1, d2);
  let n = 0;
  while (t <= last) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
    t += 86_400_000;
  }
  return n;
}

export function yearInMotion({ ctx }: SceneEnv): DraftOf<"year-in-motion"> | undefined {
  const parts = motionParts(ctx);
  if (parts.length < 2) return undefined;

  const total = parts.reduce((a, p) => a + p.view.value, 0);
  const q = { lowerBound: parts.some((p) => p.view.lowerBound), estimate: parts.some((p) => p.view.estimate) };
  const N = qualifiedNumber(total, ctx.locale, q, true);
  const n = qualifiedNumber(total, ctx.locale, q);
  const unitLabel = joinList(parts.map((p) => p.noun));
  const pw = ctx.period;

  const workingDays = weekdaysBetween(ctx.report.period.start, ctx.report.period.end);
  const perDay = workingDays > 0 ? roundForDisplay(total / workingDays) : 0;
  const comparison =
    perDay >= 1
      ? `That's roughly ${formatNumber(perDay, ctx.locale)} a working day, across the ${formatNumber(workingDays, ctx.locale)} weekdays of ${pw.the}.`
      : undefined;

  const headline = chooseLine(ctx.seed, "year-in-motion:h", [
    () => `${N} moments of work in motion`,
    () => `${capitalise(pw.your)} moved through ${n} moments`,
    () => `${N} ${unitLabel}`,
    () => `${N} moments kept ${pw.isYear ? "your year" : "your work"} moving`,
  ], null);
  const kicker = chooseKicker(ctx.seed, "year-in-motion:k", [
    () => (pw.isYear ? "Your year in motion" : "Your work in motion"),
    () => "All the moving parts",
    () => (pw.isYear ? "The year at a glance" : "At a glance"),
  ], null);

  return {
    scene: "year-in-motion",
    kicker,
    headline,
    footnote: footnote(
      ...parts.map((p) => `${p.label}: ${p.view.metric.definition}`),
      comparison && "Working days are Monday to Friday",
      SCALE_NOT_SCORE,
      completenessNote(q),
    ),
    evidenceIds: [],
    provenance: provenanceOf(parts.map((p) => p.view.metric.provenance)),
    shareable: true,
    data: {
      total,
      unitLabel,
      breakdown: parts.map((p) => ({ label: p.label, value: p.view.value, source: p.view.metric.sources[0] ?? p.source })),
      comparison,
    },
  };
}

// ---------------------------------------------------------------------------
// meeting-marathon
// ---------------------------------------------------------------------------

/** Playful but clearly defined comparisons. Values are approximations and say so. */
export const MEETING_COMPARISONS = [
  { id: "flight", label: "Dublin to New York flights", unit: "flights", hoursEach: 7.5, definition: "one Dublin to New York flight ≈ 7.5 hours" },
  { id: "marathon", label: "marathons at an average finishing time", unit: "marathons", hoursEach: 4.5, definition: "an average marathon finish ≈ 4.5 hours" },
  { id: "week", label: "full working weeks", unit: "working weeks", hoursEach: 37.5, definition: "a working week = 37.5 hours" },
  { id: "film", label: "feature-length films", unit: "films", hoursEach: 2, definition: "a feature film ≈ 2 hours" },
] as const;

export function meetingMarathon({ ctx }: SceneEnv): DraftOf<"meeting-marathon"> | undefined {
  if (ctx.sourceState("calendar") === "off") return undefined;
  const hours = ctx.metric("meetingHours");
  const count = ctx.metric("meetingCount");
  if (!hours || hours.value < 1 || !count || count.value < 1) return undefined;
  const series = ctx.metric("meetingSeries");

  const q = {
    lowerBound: hours.lowerBound || count.lowerBound,
    estimate: hours.estimate || count.estimate,
  };
  const options = MEETING_COMPARISONS.map((c) => ({ ...c, value: roundForDisplay(hours.value / c.hoursEach) })).filter(
    (c) => c.value >= 1 && c.value <= 10_000,
  );
  const cmp = options[pickIndex(ctx.seed, "meeting-marathon:cmp", options.length)];
  const comparison = cmp
    ? { label: cmp.label, value: cmp.value, unit: cmp.unit }
    : { label: "full working days", value: roundForDisplay(hours.value / 7.5), unit: "working days" };
  const comparisonDefinition = cmp?.definition ?? "a working day = 7.5 hours";

  const H = capitalise(qualify(formatHours(hours.value, ctx.locale), q));
  const h = qualify(formatHours(hours.value, ctx.locale), q);
  const C = qualifiedNumber(count.value, ctx.locale, q, true);
  const v = formatNumber(comparison.value, ctx.locale);

  const headline = chooseLine(ctx.seed, "meeting-marathon:h", [
    () => `${H} of scheduled meetings`,
    () => `${C} scheduled meetings ${ctx.period.during}`,
    () => `You had ${h} of scheduled meetings`,
    () => `${H} of scheduled meetings ≈ ${v} ${comparison.unit}`,
  ], null);
  const kicker = chooseKicker(ctx.seed, "meeting-marathon:k", [
    () => "Meeting marathon",
    () => "Calendar check",
    () => "On the schedule",
  ], null);

  return {
    scene: "meeting-marathon",
    kicker,
    headline,
    footnote: footnote(
      `Meeting hours: ${hours.metric.definition}`,
      `Meetings: ${count.metric.definition}`,
      // Said once: the meetings definition usually already says it is not proof of attendance.
      !/attendance/i.test(`${hours.metric.definition} ${count.metric.definition}`) && "This is scheduled time on your calendar, not a record of attendance",
      `Comparison is approximate: ${comparisonDefinition}`,
      completenessNote(q),
    ),
    evidenceIds: [],
    provenance: provenanceOf(hours.metric.provenance, count.metric.provenance, series?.metric.provenance),
    shareable: true,
    data: {
      hours: Math.round(hours.value * 10) / 10,
      meetings: count.value,
      recurringSeries: series?.value ?? 0,
      comparison,
    },
  };
}

// ---------------------------------------------------------------------------
// rhythm
// ---------------------------------------------------------------------------

const MONTH_KEY = /^\d{4}-\d{2}$/;
const WEEKDAY_KEYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};

function weekdayIndex(key: string): number | undefined {
  if (/^[0-6]$/.test(key)) return Number(key);
  return WEEKDAY_KEYS[key.trim().toLowerCase()];
}

/** Monthly activity: the activity.byMonth metric, else the sum of monthly breakdowns of the motion metrics. */
export function monthlyActivity(
  ctx: PlanContext,
): { values: Record<string, number>; views: MetricView[]; label: string } | undefined {
  const direct = ctx.metric("activityByMonth");
  if (direct?.metric.breakdown && Object.keys(direct.metric.breakdown).some((k) => MONTH_KEY.test(k))) {
    return { values: direct.metric.breakdown, views: [direct], label: direct.metric.label };
  }
  const values: Record<string, number> = {};
  const views: MetricView[] = [];
  const nouns: string[] = [];
  for (const p of motionParts(ctx)) {
    const b = p.view.metric.breakdown;
    if (!b) continue;
    const keys = Object.keys(b).filter((k) => MONTH_KEY.test(k));
    if (!keys.length) continue;
    views.push(p.view);
    nouns.push(p.noun);
    for (const k of keys) values[k] = (values[k] ?? 0) + (b[k] ?? 0);
  }
  return views.length ? { values, views, label: `${capitalise(joinList(nouns))} per month` } : undefined;
}

export function rhythm({ ctx }: SceneEnv): DraftOf<"rhythm"> | undefined {
  const monthly = monthlyActivity(ctx);
  if (!monthly) return undefined;
  const months = ctx.periodMonths.map((m) => ({ month: m, label: monthLabel(m), value: monthly.values[m] ?? 0 }));
  if (months.filter((m) => m.value > 0).length < 3) return undefined;
  const peak = months.reduce((best, m) => (m.value > best.value ? m : best), months[0]!);

  const weekdayView = ctx.metric("activityByWeekday");
  const byDay = new Map<number, number>();
  for (const [k, v] of Object.entries(weekdayView?.metric.breakdown ?? {})) {
    const d = weekdayIndex(k);
    if (d !== undefined) byDay.set(d, (byDay.get(d) ?? 0) + v);
  }
  const weekdays = byDay.size
    ? [1, 2, 3, 4, 5, 6, 0].map((d) => ({ day: d, label: (WEEKDAY_NAMES[d] ?? "").slice(0, 3), value: byDay.get(d) ?? 0 }))
    : [];
  const peakDay = weekdays.reduce<(typeof weekdays)[number] | undefined>((best, d) => (!best || d.value > best.value ? d : best), undefined);
  const peakWeekday = peakDay && peakDay.value > 0 ? (WEEKDAY_NAMES[peakDay.day] ?? "") : "";

  const views = [...monthly.views, ...(weekdayView && weekdays.length ? [weekdayView] : [])];
  const q = { lowerBound: views.some((v) => v.lowerBound), estimate: views.some((v) => v.estimate) };
  const peakName = monthLabel(peak.month, true);
  const metricLabel = monthly.label;

  const headline = chooseLine(ctx.seed, "rhythm:h", [
    () => `${peakName} was your busiest month`,
    () => `Peak season: ${peakName}`,
    () => `Things really picked up in ${peakName}`,
    () => (peakWeekday ? `${peakName} peaked, and ${peakWeekday}s set the pace` : undefined),
  ], null);
  const kicker = chooseKicker(ctx.seed, "rhythm:k", [
    () => "Your rhythm",
    () => "Peaks and pauses",
    () => `The shape of ${ctx.period.your}`,
  ], null);

  return {
    scene: "rhythm",
    kicker,
    headline,
    footnote: footnote(
      ...views.map((v) => v.metric.definition),
      "A sense of rhythm, not a measure of effort",
      completenessNote(q),
    ),
    evidenceIds: [],
    provenance: provenanceOf(views.map((v) => v.metric.provenance)),
    shareable: true,
    data: { metricLabel, months, peak, weekdays, peakWeekday },
  };
}
