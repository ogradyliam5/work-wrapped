import { del, get, keys, set } from "idb-keyval";
import type { UserPreferences, WrappedReport } from "@workwrapped/schema";

/**
 * Local, private persistence in the browser's IndexedDB. Optional sync to the user's own
 * OneDrive (/WorkWrapped) happens in engine.ts when signed in. Nothing is stored server-side.
 */

export interface ReportSummary {
  reportId: string;
  version: number;
  periodLabel: string;
  mode: WrappedReport["mode"];
  generatedAt: string;
  updatedAt: string;
  firstName: string;
  source: "demo" | "graph";
}

const INDEX = "ww:index";
const reportKey = (id: string) => `ww:report:${id}`;
const versionKey = (id: string, v: number) => `ww:report:${id}@v${v}`;
const PREFS = "ww:prefs";

export async function listReports(): Promise<ReportSummary[]> {
  return ((await get<ReportSummary[]>(INDEX)) ?? []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveReport(report: WrappedReport, source: "demo" | "graph", keepVersion = true): Promise<void> {
  const previous = await get<WrappedReport>(reportKey(report.reportId));
  if (keepVersion && previous && previous.version !== report.version) await set(versionKey(report.reportId, previous.version), previous);
  await set(reportKey(report.reportId), report);
  const index = (await get<ReportSummary[]>(INDEX)) ?? [];
  const summary: ReportSummary = {
    reportId: report.reportId,
    version: report.version,
    periodLabel: report.period.label,
    mode: report.mode,
    generatedAt: report.generatedAt,
    updatedAt: report.updatedAt,
    firstName: report.user.firstName,
    source,
  };
  await set(INDEX, [summary, ...index.filter((r) => r.reportId !== report.reportId)]);
}

/** A saved story that no longer matches the schema: made by an older version, so it must be built again. */
export interface OutdatedReport {
  outdated: true;
  reportId: string;
}
export type LoadedReport = WrappedReport | OutdatedReport;
export const isOutdated = (r: LoadedReport | undefined): r is OutdatedReport => !!r && "outdated" in r && r.outdated === true;

export async function loadReport(reportId: string): Promise<LoadedReport | undefined> {
  const raw = await get<unknown>(reportKey(reportId));
  if (!raw) return undefined;
  // The validator is loaded on demand so the landing page (which only lists reports) stays small.
  const { WrappedReport: Schema } = await import("@workwrapped/schema");
  const parsed = Schema.safeParse(raw);
  return parsed.success ? parsed.data : { outdated: true, reportId };
}

export async function loadVersions(reportId: string): Promise<WrappedReport[]> {
  const all = (await keys()).map(String).filter((k) => k.startsWith(`${reportKey(reportId)}@v`));
  const versions = await Promise.all(all.map((k) => get<WrappedReport>(k)));
  return versions.filter((v): v is WrappedReport => !!v).sort((a, b) => a.version - b.version);
}

export async function reportSource(reportId: string): Promise<"demo" | "graph"> {
  return (await listReports()).find((r) => r.reportId === reportId)?.source ?? "demo";
}

/** Deletes the report, every stored version and its index entry from this browser. */
export async function deleteReportLocally(reportId: string): Promise<void> {
  const all = (await keys()).map(String).filter((k) => k === reportKey(reportId) || k.startsWith(`${reportKey(reportId)}@v`));
  await Promise.all(all.map((k) => del(k)));
  const index = (await get<ReportSummary[]>(INDEX)) ?? [];
  await set(INDEX, index.filter((r) => r.reportId !== reportId));
}

export async function deleteEverythingLocally(): Promise<void> {
  const all = (await keys()).map(String).filter((k) => k.startsWith("ww:"));
  await Promise.all(all.map((k) => del(k)));
}

export async function loadPreferences(): Promise<UserPreferences | undefined> {
  return get<UserPreferences>(PREFS);
}
export async function savePreferences(p: UserPreferences): Promise<void> {
  await set(PREFS, p);
}
