import { OneDriveLedgerStore as GraphOneDriveLedgerStore, StoredReportInvalidError } from "@workwrapped/graph";
import { UserPreferences, WrappedReport } from "@workwrapped/schema";
import type { EntraConfig } from "./config";
import type { Identity } from "./identity";
import { createOboTokenProvider, type TokenProvider } from "./auth/obo";
import { OutdatedReportError, sortNewestFirst, toListEntry, type LedgerStore, type ReportListEntry, type UserLedger } from "./store";

/**
 * Production ledger: the user's own OneDrive (/WorkWrapped, the same folder the web app writes) through @workwrapped/graph's
 * OneDriveLedgerStore, authorised with an on-behalf-of token derived from the caller's
 * validated bearer token. The server keeps no copy of the ledger.
 *
 * API: new OneDriveLedgerStore({ tokenProvider }) with save(report), load(reportId?),
 * list(), delete(reportId?). Preference persistence is used when the graph package offers
 * loadPreferences()/savePreferences(); otherwise preference updates are rejected.
 */
interface GraphLedger {
  save(report: WrappedReport): Promise<unknown>;
  load(reportId?: string): Promise<unknown>;
  list(): Promise<unknown>;
  delete(reportId?: string): Promise<unknown>;
  loadPreferences?(): Promise<unknown>;
  savePreferences?(preferences: UserPreferences): Promise<unknown>;
  saveExport?(fileName: string, body: string): Promise<{ name: string; webUrl?: string }>;
  deleteFolder?(): Promise<boolean>;
}
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
type GraphLedgerCtor = new (options: { tokenProvider: TokenProvider; fetchImpl?: FetchLike }) => GraphLedger;

let ctorPromise: Promise<GraphLedgerCtor | undefined> | undefined;

async function loadGraphLedgerCtor(): Promise<GraphLedgerCtor | undefined> {
  ctorPromise ??= (async () => {
    try {
      const mod = { OneDriveLedgerStore: GraphOneDriveLedgerStore as unknown as GraphLedgerCtor };
      return typeof mod.OneDriveLedgerStore === "function" ? mod.OneDriveLedgerStore : undefined;
    } catch {
      return undefined;
    }
  })();
  return ctorPromise;
}

function asEntries(value: unknown): ReportListEntry[] {
  if (!Array.isArray(value)) return [];
  const out: ReportListEntry[] = [];
  for (const item of value) {
    const full = WrappedReport.safeParse(item);
    if (full.success) {
      out.push(toListEntry(full.data));
      continue;
    }
    const v = item as Partial<ReportListEntry> & { period?: { label?: string } };
    if (v && typeof v.reportId === "string") {
      out.push({
        reportId: v.reportId,
        periodLabel: v.periodLabel ?? v.period?.label ?? "",
        generatedAt: v.generatedAt ?? "",
        updatedAt: v.updatedAt ?? v.generatedAt ?? "",
        version: typeof v.version === "number" ? v.version : 0,
        mode: v.mode ?? "analytics",
      });
    }
  }
  return sortNewestFirst(out);
}

export class OneDriveLedgerAdapter implements LedgerStore {
  readonly kind = "onedrive";

  constructor(
    private readonly entra: EntraConfig,
    private readonly makeTokenProvider: (identity: Identity) => TokenProvider = (identity) => {
      if (!identity.accessToken) throw new Error("No user assertion available for the on-behalf-of flow.");
      return createOboTokenProvider(entra, identity.accessToken, { tenantId: identity.tenantId });
    },
    /** Graph fetch (tests). */
    private readonly fetchImpl?: FetchLike,
  ) {}

  forUser(identity: Identity, buildTokens?: TokenProvider): UserLedger {
    const tokens = buildTokens ?? this.makeTokenProvider(identity);
    let ledger: Promise<GraphLedger> | undefined;
    const get = () =>
      (ledger ??= loadGraphLedgerCtor().then((Ctor) => {
        if (!Ctor) throw new Error("OneDrive ledger storage is unavailable (@workwrapped/graph OneDriveLedgerStore not found).");
        return new Ctor({ tokenProvider: tokens, ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}) });
      }));

    return {
      saveReport: async (report) => {
        await (await get()).save(WrappedReport.parse(report));
      },
      loadReport: async (reportId) => {
        let value: unknown;
        try {
          value = await (await get()).load(reportId);
        } catch (err) {
          if (err instanceof StoredReportInvalidError) throw new OutdatedReportError(err.reportId);
          throw err;
        }
        if (value === undefined) return undefined;
        const parsed = WrappedReport.safeParse(value);
        if (!parsed.success) throw new OutdatedReportError(reportId ?? "latest");
        return reportId && parsed.data.reportId !== reportId ? undefined : parsed.data;
      },
      listReports: async () => asEntries(await (await get()).list()),
      deleteReport: async (reportId) => {
        const before = reportId ? 1 : asEntries(await (await get()).list()).length;
        const result = await (await get()).delete(reportId);
        return typeof result === "number" ? result : before;
      },
      loadPreferences: async () => {
        const l = await get();
        if (!l.loadPreferences) return undefined;
        const parsed = UserPreferences.safeParse(await l.loadPreferences());
        return parsed.success ? parsed.data : undefined;
      },
      savePreferences: async (preferences) => {
        const l = await get();
        if (!l.savePreferences) throw new Error("Saving preferences to OneDrive is not supported by this build yet.");
        await l.savePreferences(UserPreferences.parse(preferences));
      },
      deleteAll: async () => {
        const l = await get();
        const reports = asEntries(await l.list()).length;
        const preferences = l.loadPreferences ? (await l.loadPreferences().catch(() => undefined)) !== undefined : false;
        // The whole /WorkWrapped folder (reports, index, preferences, exports) goes to the person's recycle bin.
        if (l.deleteFolder) await l.deleteFolder();
        else await l.delete();
        return { reports, preferences };
      },
      saveExport: async (fileName, html) => {
        const l = await get();
        if (!l.saveExport) throw new Error("Saving exports to OneDrive isn't supported by this build.");
        return l.saveExport(fileName, html);
      },
    };
  }
}
