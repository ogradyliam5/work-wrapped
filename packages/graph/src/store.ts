import { UserPreferences, WrappedReport } from "@workwrapped/schema";
import { GraphClient, GraphError, type GraphClientOptions } from "./client";
import { GRAPH_SCOPES } from "./scopes";
import type { FetchLike, TokenProvider } from "./types";

/** A stored report that no longer matches the schema (saved by an older version). */
export class StoredReportInvalidError extends Error {
  constructor(
    readonly reportId: string,
    details: string,
  ) {
    super(`Stored report ${reportId} failed validation: ${details}`);
    this.name = "StoredReportInvalidError";
  }
}

export interface LedgerIndexEntry {
  reportId: string;
  version: number;
  periodLabel: string;
  /** Inclusive period dates (absent in indexes written before custom periods). */
  periodStart?: string;
  periodEnd?: string;
  generatedAt: string;
  savedAt: string;
}

export interface LedgerIndex {
  schemaVersion: "1";
  reports: LedgerIndexEntry[];
}

export interface OneDriveLedgerStoreOptions {
  tokenProvider: TokenProvider;
  fetchImpl?: FetchLike;
  /** Folder under the drive root (default "WorkWrapped"). */
  folder?: string;
  signal?: AbortSignal;
  sleep?: GraphClientOptions["sleep"];
  now?: () => Date;
}

/**
 * Default persistence: the report JSON lives in the user's OWN OneDrive, never in a WorkWrapped
 * service store. Layout: /WorkWrapped/{reportId}.json + /WorkWrapped/index.json.
 * Delegated Files.ReadWrite (least privilege for arbitrary paths in the user's drive; the
 * AppFolder scope only covers /special/approot).
 */
export class OneDriveLedgerStore {
  private readonly client: GraphClient;
  private readonly folder: string;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => Date;
  private readonly scopes = [...GRAPH_SCOPES.ledgerStore];

  constructor(opts: OneDriveLedgerStoreOptions) {
    this.folder = (opts.folder ?? "WorkWrapped").replace(/^\/+|\/+$/g, "");
    this.fetchImpl = opts.fetchImpl ?? ((i, init) => globalThis.fetch(i, init));
    this.now = opts.now ?? (() => new Date());
    this.client = new GraphClient({
      tokenProvider: opts.tokenProvider,
      fetchImpl: this.fetchImpl,
      ...(opts.signal ? { signal: opts.signal } : {}),
      ...(opts.sleep ? { sleep: opts.sleep } : {}),
    });
  }

  private itemPath(name: string): string {
    return `/me/drive/root:/${encodeURIComponent(this.folder)}/${encodeURIComponent(name)}`;
  }

  private static fileName(reportId: string): string {
    if (!/^[A-Za-z0-9._-]+$/.test(reportId)) throw new Error(`Unsafe report id for a file name: ${reportId}`);
    return `${reportId}.json`;
  }

  /** Download a file's JSON, or undefined on 404. Uses the pre-authenticated downloadUrl (no bearer token sent). */
  private async readJson(name: string): Promise<unknown | undefined> {
    let meta: { "@microsoft.graph.downloadUrl"?: string };
    try {
      meta = await this.client.get(this.itemPath(name), this.scopes);
    } catch (e) {
      if (e instanceof GraphError && e.status === 404) return undefined;
      throw e;
    }
    const url = meta["@microsoft.graph.downloadUrl"];
    const text = url
      ? await this.fetchImpl(url, { ...(this.client.signal ? { signal: this.client.signal } : {}) }).then(async (r) => {
          if (!r.ok) throw new GraphError(r.status, `HTTP${r.status}`, "Download failed", url);
          return r.text();
        })
      : await this.client.request<string>(`${this.itemPath(name)}:/content`, { scopes: this.scopes, raw: true });
    return JSON.parse(text);
  }

  private async writeJson(name: string, value: unknown): Promise<void> {
    const body = JSON.stringify(value, null, 2);
    const put = () => this.client.request(`${this.itemPath(name)}:/content`, { scopes: this.scopes, method: "PUT", body, headers: { "Content-Type": "application/json" } });
    try {
      await put();
    } catch (e) {
      // Whether PUT-by-path creates missing parent folders is not documented; create it explicitly and retry once.
      if (!(e instanceof GraphError) || (e.status !== 404 && e.code !== "itemNotFound")) throw e;
      await this.ensureFolder();
      await put();
    }
  }

  private async ensureFolder(): Promise<void> {
    try {
      await this.client.request("/me/drive/root/children", {
        scopes: this.scopes,
        method: "POST",
        body: { name: this.folder, folder: {}, "@microsoft.graph.conflictBehavior": "fail" },
      });
    } catch (e) {
      if (!(e instanceof GraphError) || e.status !== 409) throw e;
    }
  }

  private async readIndex(): Promise<LedgerIndex> {
    const raw = (await this.readJson("index.json")) as Partial<LedgerIndex> | undefined;
    return { schemaVersion: "1", reports: Array.isArray(raw?.reports) ? raw.reports : [] };
  }

  async save(report: WrappedReport): Promise<LedgerIndexEntry> {
    const valid = WrappedReport.parse(report);
    await this.writeJson(OneDriveLedgerStore.fileName(valid.reportId), valid);
    const index = await this.readIndex();
    const entry: LedgerIndexEntry = {
      reportId: valid.reportId,
      version: valid.version,
      periodLabel: valid.period.label,
      periodStart: valid.period.start,
      periodEnd: valid.period.end,
      generatedAt: valid.generatedAt,
      savedAt: this.now().toISOString(),
    };
    index.reports = [entry, ...index.reports.filter((r) => r.reportId !== valid.reportId)];
    await this.writeJson("index.json", index);
    return entry;
  }

  /** Load one report (latest saved when omitted). Returns undefined when nothing is stored. Throws when the stored JSON is not a valid WrappedReport. */
  async load(reportId?: string): Promise<WrappedReport | undefined> {
    const id = reportId ?? (await this.list())[0]?.reportId;
    if (!id) return undefined;
    const raw = await this.readJson(OneDriveLedgerStore.fileName(id));
    if (raw === undefined) return undefined;
    const parsed = WrappedReport.safeParse(raw);
    if (!parsed.success) throw new StoredReportInvalidError(id, parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    return parsed.data;
  }

  /** Index entries, most recently saved first. */
  async list(): Promise<LedgerIndexEntry[]> {
    const index = await this.readIndex();
    return [...index.reports].sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));
  }

  /**
   * Delete one report, or every report plus the index when reportId is omitted.
   * OneDrive moves deleted items to the user's recycle bin (Graph DELETE semantics).
   */
  async delete(reportId?: string): Promise<string[]> {
    const index = await this.readIndex();
    const targets = reportId ? [reportId] : index.reports.map((r) => r.reportId);
    const removed: string[] = [];
    for (const id of targets) {
      try {
        await this.client.request(this.itemPath(OneDriveLedgerStore.fileName(id)), { scopes: this.scopes, method: "DELETE" });
        removed.push(id);
      } catch (e) {
        if (!(e instanceof GraphError) || e.status !== 404) throw e;
      }
    }
    if (reportId) {
      index.reports = index.reports.filter((r) => r.reportId !== reportId);
      await this.writeJson("index.json", index);
    } else {
      try {
        await this.client.request(this.itemPath("index.json"), { scopes: this.scopes, method: "DELETE" });
      } catch (e) {
        if (!(e instanceof GraphError) || e.status !== 404) throw e;
      }
    }
    return removed;
  }

  /**
   * Save a file the person chose to export (for example a portable HTML of selected scenes) to
   * /WorkWrapped/exports in their own OneDrive, creating the folders on first use. Returns its name and link.
   */
  async saveExport(fileName: string, body: string, contentType = "text/html; charset=utf-8"): Promise<{ name: string; webUrl?: string }> {
    if (!/^[A-Za-z0-9 ._()-]{1,120}$/.test(fileName) || fileName.includes("..")) throw new Error("Unsafe export file name.");
    const path = `/me/drive/root:/${encodeURIComponent(this.folder)}/exports/${encodeURIComponent(fileName)}:/content`;
    const put = () => this.client.request<{ name?: string; webUrl?: string }>(path, { scopes: this.scopes, method: "PUT", body, headers: { "Content-Type": contentType } });
    let item: { name?: string; webUrl?: string };
    try {
      item = await put();
    } catch (e) {
      if (!(e instanceof GraphError) || (e.status !== 404 && e.code !== "itemNotFound")) throw e;
      await this.ensureFolder();
      try {
        await this.client.request(`/me/drive/root:/${encodeURIComponent(this.folder)}:/children`, {
          scopes: this.scopes,
          method: "POST",
          body: { name: "exports", folder: {}, "@microsoft.graph.conflictBehavior": "fail" },
        });
      } catch (err) {
        if (!(err instanceof GraphError) || err.status !== 409) throw err;
      }
      item = await put();
    }
    return { name: item.name ?? fileName, ...(item.webUrl ? { webUrl: item.webUrl } : {}) };
  }

  /**
   * Delete the whole /WorkWrapped folder: reports, index, preferences and exports. OneDrive keeps it in
   * the person's recycle bin (Graph DELETE semantics). Returns false when there was nothing to delete.
   */
  async deleteFolder(): Promise<boolean> {
    try {
      await this.client.request(`/me/drive/root:/${encodeURIComponent(this.folder)}`, { scopes: this.scopes, method: "DELETE" });
      return true;
    } catch (e) {
      if (e instanceof GraphError && e.status === 404) return false;
      throw e;
    }
  }

  /** The user's WorkWrapped preferences (/WorkWrapped/preferences.json), shared by the web app and the agent. */
  async loadPreferences(): Promise<UserPreferences | undefined> {
    const raw = await this.readJson("preferences.json");
    if (raw === undefined) return undefined;
    const parsed = UserPreferences.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  }

  async savePreferences(preferences: UserPreferences): Promise<void> {
    await this.writeJson("preferences.json", UserPreferences.parse(preferences));
  }
}
