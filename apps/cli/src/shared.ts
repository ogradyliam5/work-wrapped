import type { ReportingPeriod } from "@workwrapped/schema";
export { WrappedReport } from "@workwrapped/schema";

/** "2026" | "rolling" | "2026-01-01:2026-06-30"; default: current calendar year to date. */
export function defaultsForPeriod(spec: string | undefined, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, today = new Date()): ReportingPeriod {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (spec?.includes(":")) {
    const [start, end] = spec.split(":") as [string, string];
    return { kind: "custom", start, end, timeZone, label: `${start} – ${end}` };
  }
  if (spec === "rolling") {
    const start = new Date(today);
    start.setUTCFullYear(start.getUTCFullYear() - 1);
    start.setUTCDate(start.getUTCDate() + 1);
    return { kind: "rolling-12-months", start: iso(start), end: iso(today), timeZone, label: "Last 12 months" };
  }
  const year = spec && /^\d{4}$/.test(spec) ? Number(spec) : today.getUTCFullYear();
  const end = `${year}-12-31` < iso(today) ? `${year}-12-31` : iso(today);
  return { kind: "calendar-year", start: `${year}-01-01`, end, timeZone, label: String(year) };
}
