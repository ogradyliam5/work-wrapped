import type { NormalisedRecord, ReportingPeriod, SourceCheckpoint, SourceType, User, UserPreferences } from "@workwrapped/schema";
import type { GraphClient } from "../client";
import type { AcquisitionLimits, SelectedChannel } from "../types";

export interface SourceContext {
  source: SourceType;
  client: GraphClient;
  user: User;
  period: ReportingPeriod;
  /** Inclusive UTC instant of the period start (local midnight in the user's zone). */
  start: Date;
  /** Exclusive UTC instant of the period end. */
  end: Date;
  preferences: UserPreferences;
  limits: AcquisitionLimits;
  scopes: string[];
  /** True when contentAccess = "metadata-and-snippets". */
  snippets: boolean;
  channels: SelectedChannel[];
  /** Mutated in place after every page so an aborted run can resume. */
  checkpoint: SourceCheckpoint;
  /**
   * Hand over the records of one processed page. Call AFTER updating checkpoint.cursor so that the
   * emitted records and the checkpoint always agree (an aborted run can then resume without gaps).
   */
  emit(records: readonly NormalisedRecord[], message?: string): void;
  note(message: string): void;
  /** True once the run's reading ceiling (limits.maxDurationMs) has passed: stop paging and mark the source truncated. */
  timeUp(): boolean;
  /** How many items this source is expected to hold, when the service can say: progress reads "of about N". */
  expect(total: number): void;
}

/** The note a source writes when the reading ceiling stops it. */
export function ceilingNote(limits: Pick<AcquisitionLimits, "maxDurationMs">): string {
  const minutes = Math.round(limits.maxDurationMs / 60_000);
  return `Stopped after ${minutes} minute${minutes === 1 ? "" : "s"} of reading (limit maxDurationMs); later items were not read.`;
}

export interface SourceOutcome {
  /** Records emitted by this run (excluding records carried over from a resumed run). */
  count: number;
  /** A configured cap stopped retrieval before the period was fully covered. */
  truncated: boolean;
  /** Some sub-requests failed (e.g. one chat or list) but the source still produced data. */
  partial: boolean;
  /** False for search/sampled sources. */
  exhaustive: boolean;
}

/** Graph OData datetime literal (no quotes, no milliseconds). */
export function odataDate(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function inPeriod(iso: string | undefined, ctx: Pick<SourceContext, "start" | "end">): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return t >= ctx.start.getTime() && t < ctx.end.getTime();
}

/** Build a Graph query string keeping OData `$` keys literal and encoding values. */
export function query(params: Record<string, string | number | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v)).replace(/%2C/g, ",").replace(/%24/g, "$")}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export function parseCursor<T>(cursor: string | undefined): T | undefined {
  if (!cursor) return undefined;
  try {
    return JSON.parse(cursor) as T;
  } catch {
    return undefined;
  }
}
