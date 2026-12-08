import type { ReportingPeriod } from "@workwrapped/schema";

/**
 * How the story talks about its period. A calendar year reads "your 2026"; a named period reads
 * "your promotion period"; plain dates read "your March – August 2026"; a rolling year reads
 * "your last 12 months". Every scene uses these instead of writing "this year".
 */
export interface PeriodWords {
  /** True for a calendar year or the last 12 months: "year" wording reads naturally. */
  isYear: boolean;
  /** "2026", "promotion period", "last 12 months", "March – August 2026". */
  bare: string;
  /** "your 2026", "your promotion period", "your last 12 months". */
  your: string;
  /** Used where the period stands alone: "2026", "your promotion period", "the last 12 months". */
  the: string;
  /** For kickers and titles: "2026", "Promotion period", "The last 12 months". */
  title: string;
  /** Generic noun: "year" or "period". */
  span: "year" | "period";
  /** "this year", "in this period". */
  during: string;
  /** What follows the period: "2027", "the year ahead", "the months ahead". */
  next: string;
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** "Promotion period" -> "promotion period"; acronyms and names ("Q3 review", "Atlas launch") keep their case. */
function softLower(name: string): string {
  const first = name.split(/\s+/)[0] ?? "";
  const looksLikeWord = /^[A-Z][a-z]+$/.test(first);
  const common = /^(promotion|review|performance|probation|annual|mid-?year|end-?of-?year|first|last|my|our|the|this|summer|winter|spring|autumn|fall|quarter|half|year|period|secondment|maternity|paternity|parental|onboarding|contract|project)$/i;
  return looksLikeWord && common.test(first) ? first.toLowerCase() + name.slice(first.length) : name;
}

export function periodWords(period: Pick<ReportingPeriod, "kind" | "label" | "end"> & { name?: string }): PeriodWords {
  const endYear = Number(period.end.slice(0, 4));
  const followingYear = Number.isFinite(endYear) ? String(endYear + 1) : "the year ahead";
  const name = period.name?.trim();

  if (name) {
    const bare = softLower(name.replace(/^(my|your|the)\s+/i, ""));
    const isYear = period.kind === "calendar-year" || period.kind === "rolling-12-months";
    return {
      isYear,
      bare,
      your: `your ${bare}`,
      the: `your ${bare}`,
      title: cap(bare),
      span: isYear ? "year" : "period",
      during: isYear ? "this year" : "in this period",
      next: period.kind === "calendar-year" ? followingYear : "the months ahead",
    };
  }
  if (period.kind === "calendar-year") {
    return { isYear: true, bare: period.label, your: `your ${period.label}`, the: period.label, title: period.label, span: "year", during: "this year", next: followingYear };
  }
  if (period.kind === "rolling-12-months") {
    return { isYear: true, bare: "last 12 months", your: "your last 12 months", the: "the last 12 months", title: "The last 12 months", span: "year", during: "over the last 12 months", next: "the year ahead" };
  }
  const bare = period.label.replace(/^the\s+/i, "");
  const relative = /^last\s/i.test(bare);
  return {
    isYear: false,
    bare,
    your: `your ${bare}`,
    the: relative ? `the ${bare}` : bare,
    title: cap(relative ? `the ${bare}` : bare),
    span: "period",
    during: relative ? `over the ${bare}` : "in this period",
    next: "the months ahead",
  };
}

export { cap as capitalise };
