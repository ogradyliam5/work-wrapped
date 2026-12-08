import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { UserPreferences, WrappedReport } from "@workwrapped/schema";
import type { Identity } from "./identity";
import type { TokenProvider } from "./auth/obo";

/**
 * Per-user ledger persistence.
 *
 * `LedgerStore.forUser(identity)` returns a handle scoped to exactly one user; tool handlers
 * only ever obtain data through that handle, so cross-user access is structurally impossible.
 * Implementations: MemoryLedgerStore (tests), FileLedgerStore (.data/<userId>/… for dev),
 * OneDriveLedgerAdapter (production; the user's own OneDrive via OBO — see onedrive-store.ts).
 */
export interface ReportListEntry {
  reportId: string;
  periodLabel: string;
  generatedAt: string;
  updatedAt: string;
  version: number;
  mode: WrappedReport["mode"];
}

/** A saved story exists but no longer parses: it was made by an older version and must be built again. */
export class OutdatedReportError extends Error {
  constructor(readonly reportId: string) {
    super(`Report ${reportId} was made by an older version of WorkWrapped.`);
    this.name = "OutdatedReportError";
  }
}

export interface UserLedger {
  saveReport(report: WrappedReport): Promise<void>;
  /** Latest report (by updatedAt) when no id is given. Throws OutdatedReportError when a stored report no longer parses. */
  loadReport(reportId?: string): Promise<WrappedReport | undefined>;
  listReports(): Promise<ReportListEntry[]>;
  /** Delete one report, or all reports when no id is given. Returns how many were removed. */
  deleteReport(reportId?: string): Promise<number>;
  loadPreferences(): Promise<UserPreferences | undefined>;
  savePreferences(preferences: UserPreferences): Promise<void>;
  /** Remove every report and preference for the user (on OneDrive: the whole /WorkWrapped folder, to the recycle bin). */
  deleteAll(): Promise<{ reports: number; preferences: boolean }>;
  /** Save a file the person chose to export to /WorkWrapped/exports (OneDrive only). */
  saveExport?(fileName: string, html: string): Promise<{ name: string; webUrl?: string }>;
}

export interface LedgerStore {
  readonly kind: string;
  /**
   * The caller's ledger. `tokens` overrides how a Graph-backed store authenticates (a server build
   * saves with its own renewable tokens); stores without Graph ignore it.
   */
  forUser(identity: Identity, tokens?: TokenProvider): UserLedger;
}

export function toListEntry(report: WrappedReport): ReportListEntry {
  return {
    reportId: report.reportId,
    periodLabel: report.period.label,
    generatedAt: report.generatedAt,
    updatedAt: report.updatedAt,
    version: report.version,
    mode: report.mode,
  };
}

export function sortNewestFirst(entries: ReportListEntry[]): ReportListEntry[] {
  return [...entries].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

const clone = <T>(value: T): T => structuredClone(value);

// ---------------------------------------------------------------- memory

interface MemoryUser {
  reports: Map<string, WrappedReport>;
  preferences?: UserPreferences;
}

export class MemoryLedgerStore implements LedgerStore {
  readonly kind = "memory";
  private readonly users = new Map<string, MemoryUser>();

  forUser(identity: Identity): UserLedger {
    const key = identity.userId;
    const bucket = () => {
      let u = this.users.get(key);
      if (!u) {
        u = { reports: new Map() };
        this.users.set(key, u);
      }
      return u;
    };
    return {
      saveReport: async (report) => {
        bucket().reports.set(report.reportId, clone(WrappedReport.parse(report)));
      },
      loadReport: async (reportId) => {
        const reports = bucket().reports;
        if (reportId) {
          const r = reports.get(reportId);
          return r ? clone(r) : undefined;
        }
        const latest = sortNewestFirst([...reports.values()].map(toListEntry))[0];
        return latest ? clone(reports.get(latest.reportId)) : undefined;
      },
      listReports: async () => sortNewestFirst([...bucket().reports.values()].map(toListEntry)),
      deleteReport: async (reportId) => {
        const reports = bucket().reports;
        if (reportId) return reports.delete(reportId) ? 1 : 0;
        const n = reports.size;
        reports.clear();
        return n;
      },
      loadPreferences: async () => {
        const p = bucket().preferences;
        return p ? clone(p) : undefined;
      },
      savePreferences: async (preferences) => {
        bucket().preferences = clone(UserPreferences.parse(preferences));
      },
      deleteAll: async () => {
        const u = this.users.get(key);
        const result = { reports: u?.reports.size ?? 0, preferences: !!u?.preferences };
        this.users.delete(key);
        return result;
      },
    };
  }
}

// ---------------------------------------------------------------- file

/**
 * Map an arbitrary id to a safe single path segment. Entra object ids (GUIDs) and our own
 * report ids pass through unchanged; anything else is replaced by a hash, so ids like
 * "../x" can never escape the user's directory.
 */
export function safeSegment(id: string): string {
  if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) return id;
  return `h_${createHash("sha256").update(id).digest("hex").slice(0, 40)}`;
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), "utf8");
  await rename(tmp, path);
}

/** Dev/test store: `<root>/<userId>/reports/<reportId>.json` and `<root>/<userId>/preferences.json`. */
export class FileLedgerStore implements LedgerStore {
  readonly kind = "file";
  readonly root: string;

  constructor(root = ".data") {
    this.root = resolve(root);
  }

  userDir(userId: string): string {
    return join(this.root, safeSegment(userId));
  }

  forUser(identity: Identity): UserLedger {
    const dir = this.userDir(identity.userId);
    const reportsDir = join(dir, "reports");
    const prefsPath = join(dir, "preferences.json");
    const reportPath = (id: string) => join(reportsDir, `${safeSegment(id)}.json`);

    const readAll = async (): Promise<WrappedReport[]> => {
      let names: string[] = [];
      try {
        names = await readdir(reportsDir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw err;
      }
      const out: WrappedReport[] = [];
      for (const name of names.filter((n) => n.endsWith(".json"))) {
        const parsed = WrappedReport.safeParse(await readJson(join(reportsDir, name)));
        if (parsed.success) out.push(parsed.data);
      }
      return out;
    };

    return {
      saveReport: async (report) => {
        const valid = WrappedReport.parse(report);
        await mkdir(reportsDir, { recursive: true });
        await writeJsonAtomic(reportPath(valid.reportId), valid);
      },
      loadReport: async (reportId) => {
        if (reportId) {
          const raw = await readJson(reportPath(reportId));
          if (raw === undefined) return undefined;
          const parsed = WrappedReport.safeParse(raw);
          if (!parsed.success) throw new OutdatedReportError(reportId);
          return parsed.data.reportId === reportId ? parsed.data : undefined;
        }
        const all = await readAll();
        const latest = sortNewestFirst(all.map(toListEntry))[0];
        return latest ? all.find((r) => r.reportId === latest.reportId) : undefined;
      },
      listReports: async () => sortNewestFirst((await readAll()).map(toListEntry)),
      deleteReport: async (reportId) => {
        if (reportId) {
          const exists = (await readJson(reportPath(reportId))) !== undefined;
          await rm(reportPath(reportId), { force: true });
          return exists ? 1 : 0;
        }
        const n = (await readAll()).length;
        await rm(reportsDir, { recursive: true, force: true });
        return n;
      },
      loadPreferences: async () => {
        const parsed = UserPreferences.safeParse(await readJson(prefsPath));
        return parsed.success ? parsed.data : undefined;
      },
      savePreferences: async (preferences) => {
        await mkdir(dir, { recursive: true });
        await writeJsonAtomic(prefsPath, UserPreferences.parse(preferences));
      },
      deleteAll: async () => {
        const reports = (await readAll()).length;
        const preferences = (await readJson(prefsPath)) !== undefined;
        await rm(dir, { recursive: true, force: true });
        return { reports, preferences };
      },
    };
  }
}
