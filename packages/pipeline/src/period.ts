import type { ReportingPeriod } from "@workwrapped/schema";

/** The period the person chose, before their time zone is known. Dates are inclusive YYYY-MM-DD. */
export interface PeriodChoice {
  kind: ReportingPeriod["kind"];
  start: string;
  end: string;
  /** Their own name for it, e.g. "Promotion period". */
  name?: string;
  /** "2026", "Promotion period" or "March – August 2026". */
  label: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Earliest date a story may start from. */
export const EARLIEST_DATE = "2015-01-01";
/** Shortest and longest periods: a week is the least that makes a story; two years keeps runs bounded. */
export const MIN_PERIOD_DAYS = 7;
export const MAX_PERIOD_DAYS = 731;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const parts = (d: string) => d.split("-").map(Number) as [number, number, number];
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const isRealDate = (d: string) => ISO_DATE.test(d) && iso(new Date(`${d}T00:00:00Z`)) === d;
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addMonths = (d: string, n: number) => {
  const [y, m, day] = parts(d);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const dd = Math.min(day, lastDayOfMonth(t.getUTCFullYear(), t.getUTCMonth() + 1));
  return iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), dd)));
};
const addDays = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));

/**
 * A readable label for a date range: "March – August 2026" when it starts on the 1st and ends on a
 * month end, "3 Mar – 28 Aug 2026" otherwise; the year is repeated only when it changes.
 */
export function rangeLabel(start: string, end: string): string {
  const [sy, sm, sd] = parts(start);
  const [ey, em, ed] = parts(end);
  const wholeMonths = sd === 1 && ed === lastDayOfMonth(ey, em);
  if (wholeMonths) {
    if (sy === ey && sm === em) return `${MONTHS[sm - 1]} ${sy}`;
    return sy === ey ? `${MONTHS[sm - 1]} – ${MONTHS[em - 1]} ${ey}` : `${MONTHS[sm - 1]} ${sy} – ${MONTHS[em - 1]} ${ey}`;
  }
  return sy === ey ? `${sd} ${SHORT[sm - 1]} – ${ed} ${SHORT[em - 1]} ${ey}` : `${sd} ${SHORT[sm - 1]} ${sy} – ${ed} ${SHORT[em - 1]} ${ey}`;
}

export interface PeriodRequest {
  year?: number;
  from?: string;
  to?: string;
  /** "last-12-months" or "last-6-months" (ends today). */
  preset?: "last-12-months" | "last-6-months";
  name?: string;
}

/**
 * Turn what the person asked for into a period, or explain why it can't be used.
 * Rules: dates are real YYYY-MM-DD dates, nothing before 2015 or after today, the start is before
 * the end, and the span is between a week and two years. A year that isn't over ends today.
 */
export function resolvePeriodChoice(req: PeriodRequest, today = new Date()): { ok: true; period: PeriodChoice } | { ok: false; error: string } {
  const t = iso(today);
  const name = req.name?.replace(/\s+/g, " ").trim().slice(0, 60) || undefined;
  const named = (p: Omit<PeriodChoice, "label" | "name">, fallback: string): PeriodChoice => ({ ...p, ...(name ? { name } : {}), label: name ?? fallback });

  if (req.from || req.to || req.preset) {
    let start: string;
    let end: string;
    if (req.preset) {
      end = t;
      start = addDays(addMonths(t, req.preset === "last-12-months" ? -12 : -6), 1);
    } else {
      if (!req.from) return { ok: false, error: "Tell me when the period starts (from), as a date like 2026-03-01." };
      start = req.from;
      end = req.to ?? t;
    }
    if (!isRealDate(start) || !isRealDate(end)) return { ok: false, error: "Dates need to be real dates written as YYYY-MM-DD, for example 2026-03-01." };
    if (start < EARLIEST_DATE) return { ok: false, error: "Stories can start from 1 January 2015 at the earliest." };
    if (start > t) return { ok: false, error: "That period hasn't started yet. Choose a start date up to today." };
    if (end > t) end = t;
    if (end < start) return { ok: false, error: "The end date is before the start date." };
    const days = daysBetween(start, end) + 1;
    if (days < MIN_PERIOD_DAYS) return { ok: false, error: `Choose a period of at least ${MIN_PERIOD_DAYS} days so there's enough to tell a story.` };
    if (days > MAX_PERIOD_DAYS) return { ok: false, error: "Choose a period of two years or less." };
    const kind: PeriodChoice["kind"] = req.preset === "last-12-months" ? "rolling-12-months" : "custom";
    const fallback = req.preset === "last-12-months" ? "the last 12 months" : req.preset === "last-6-months" ? "the last 6 months" : rangeLabel(start, end);
    return { ok: true, period: named({ kind, start, end }, fallback) };
  }

  const year = req.year ?? today.getUTCFullYear();
  if (!Number.isInteger(year) || year < 2015) return { ok: false, error: "Choose a year from 2015 onwards." };
  if (year > today.getUTCFullYear()) return { ok: false, error: `${year} hasn't started yet. Choose ${today.getUTCFullYear()} or an earlier year.` };
  const yearEnd = `${year}-12-31`;
  return { ok: true, period: named({ kind: "calendar-year", start: `${year}-01-01`, end: t < yearEnd ? t : yearEnd }, String(year)) };
}

/** The chosen period in the user's mailbox time zone. */
export function toReportingPeriod(choice: PeriodChoice, timeZone: string): ReportingPeriod {
  return { kind: choice.kind, start: choice.start, end: choice.end, timeZone, label: choice.label, ...(choice.name ? { name: choice.name } : {}) };
}

/** Calendar-year period in the user's time zone, ending today if the year isn't over. */
export function calendarYearPeriod(year: number, timeZone: string, today = new Date()): ReportingPeriod {
  const r = resolvePeriodChoice({ year }, today);
  if (!r.ok) throw new Error(r.error);
  return toReportingPeriod(r.period, timeZone);
}

/** One-tap choices for the setup view. */
export function periodPresets(today = new Date()): Array<{ id: string; label: string; detail: string; request: PeriodRequest }> {
  const y = today.getUTCFullYear();
  const t = iso(today);
  const last12 = resolvePeriodChoice({ preset: "last-12-months" }, today);
  const last6 = resolvePeriodChoice({ preset: "last-6-months" }, today);
  const span = (r: ReturnType<typeof resolvePeriodChoice>) => (r.ok ? rangeLabel(r.period.start, r.period.end) : "");
  return [
    { id: "this-year", label: `${y} so far`, detail: rangeLabel(`${y}-01-01`, t), request: { year: y } },
    { id: "last-year", label: String(y - 1), detail: `January – December ${y - 1}`, request: { year: y - 1 } },
    { id: "last-12-months", label: "Last 12 months", detail: span(last12), request: { preset: "last-12-months" } },
    { id: "last-6-months", label: "Last 6 months", detail: span(last6), request: { preset: "last-6-months" } },
  ];
}
