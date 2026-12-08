import { createHash } from "node:crypto";
import type { ServerConfig } from "../config";
import { managedIdentityToken } from "../auth/credential";
import type { JobState } from "./jobs";

/**
 * Where build progress lives between requests. One row per person (their latest build), holding
 * only JobState: stage, percentage, message, per-source counts, report id and error text, plus a
 * flag asking the building instance to stop. Never content, settings or tokens.
 *
 * MemoryJobStore is the default (one instance). On the Organisation tier TableJobStore keeps the
 * rows in Azure Table storage so any instance can answer a progress check and builds can be limited
 * across instances. A build still runs, and holds its Graph token, only on the instance that took it.
 */
export interface JobStore {
  /**
   * Make `state` the person's job, unless they have a live one (active and heard from within
   * STALE_MS): then nothing is written and that job is returned. Atomic across instances, so of two
   * concurrent starts for one person only one wins.
   */
  claim(userKey: string, state: JobState): Promise<JobState | undefined>;
  /**
   * Save progress for the job `state.jobId`, only while the row is still that job's (`userKey` is
   * `tid:oid`; stores only ever see a hash of it). The answer tells the building instance whether to
   * carry on: "gone" (deleted, or replaced by a newer build; nothing was written) or "cancel-requested".
   */
  update(userKey: string, state: JobState): Promise<WriteOutcome>;
  /** Ask the instance running the person's active job `jobId` to stop it. False when there is no such job. */
  requestCancel(userKey: string, jobId: string): Promise<boolean>;
  get(userKey: string): Promise<JobState | undefined>;
  /** Forget a person's job (delete_my_data). */
  delete(userKey: string): Promise<void>;
  /** Builds running on any instance now: not queued, not finished, and updated within the last two minutes. */
  activeCount(): Promise<number>;
}

export type WriteOutcome = "written" | "cancel-requested" | "gone";

/** A running instance writes progress at least this often; a job silent for STALE_MS lost its instance. */
export const HEARTBEAT_MS = 30_000;
export const STALE_MS = 2 * 60_000;

const RUNNING: ReadonlySet<JobState["stage"]> = new Set(["connecting", "acquiring", "analysing", "saving"]);

/** Running (not queued or finished) and heard from within STALE_MS of `now`. */
export function isRunningFresh(state: Pick<JobState, "stage" | "updatedAt">, now: number): boolean {
  return RUNNING.has(state.stage) && now - Date.parse(state.updatedAt) < STALE_MS;
}

const isActiveStage = (state: Pick<JobState, "stage">) => state.stage === "queued" || RUNNING.has(state.stage);

/** Queued or running, and heard from within STALE_MS of `now`: the person's build, which a new start must not replace. */
export function isLive(state: Pick<JobState, "stage" | "updatedAt">, now: number): boolean {
  return isActiveStage(state) && now - Date.parse(state.updatedAt) < STALE_MS;
}

/** Table PartitionKey for a person: a hash of `tid:oid`, never the raw ids. */
export function jobPartitionKey(userKey: string): string {
  return createHash("sha256").update(`workwrapped-job:${userKey}`).digest("hex");
}

export class MemoryJobStore implements JobStore {
  private readonly rows = new Map<string, { state: JobState; cancelRequested: boolean }>();
  constructor(private readonly now: () => Date = () => new Date()) {}

  async claim(userKey: string, state: JobState): Promise<JobState | undefined> {
    const row = this.rows.get(jobPartitionKey(userKey));
    if (row && isLive(row.state, this.now().getTime())) return structuredClone(row.state);
    this.rows.set(jobPartitionKey(userKey), { state: structuredClone(state), cancelRequested: false });
    return undefined;
  }
  async update(userKey: string, state: JobState): Promise<WriteOutcome> {
    const row = this.rows.get(jobPartitionKey(userKey));
    if (!row || row.state.jobId !== state.jobId) return "gone";
    row.state = structuredClone(state);
    return row.cancelRequested ? "cancel-requested" : "written";
  }
  async requestCancel(userKey: string, jobId: string): Promise<boolean> {
    const row = this.rows.get(jobPartitionKey(userKey));
    if (!row || row.state.jobId !== jobId || !isActiveStage(row.state)) return false;
    row.cancelRequested = true;
    return true;
  }
  async get(userKey: string): Promise<JobState | undefined> {
    const row = this.rows.get(jobPartitionKey(userKey));
    return row ? structuredClone(row.state) : undefined;
  }
  async delete(userKey: string): Promise<void> {
    this.rows.delete(jobPartitionKey(userKey));
  }
  async activeCount(): Promise<number> {
    const t = this.now().getTime();
    return [...this.rows.values()].filter((r) => isRunningFresh(r.state, t)).length;
  }
}

/** One table row: JobState's fields only (objects as JSON text), keyed by the hashed person. */
interface JobEntity {
  PartitionKey: string;
  RowKey: string;
  JobId: string;
  Stage: string;
  Percent: number;
  Message: string;
  Counts: string;
  StartedAt: string;
  UpdatedAt: string;
  CompletedAt?: string;
  ReportId?: string;
  Error?: string;
  /** Another instance asked the building instance to stop this job (delete_my_data). */
  CancelRequested?: boolean;
}

const ROW_KEY = "latest";
const TABLE_API_VERSION = "2020-12-06";

function toEntity(userKey: string, s: JobState, cancelRequested = false): JobEntity {
  return {
    PartitionKey: jobPartitionKey(userKey),
    RowKey: ROW_KEY,
    JobId: s.jobId,
    Stage: s.stage,
    Percent: s.percent,
    Message: s.message,
    Counts: JSON.stringify(s.counts),
    StartedAt: s.startedAt,
    UpdatedAt: s.updatedAt,
    ...(s.completedAt ? { CompletedAt: s.completedAt } : {}),
    ...(s.reportId ? { ReportId: s.reportId } : {}),
    ...(s.error ? { Error: JSON.stringify(s.error) } : {}),
    ...(cancelRequested ? { CancelRequested: true } : {}),
  };
}

function parseJson<T>(text: string | undefined, fallback: T): T {
  try {
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

function fromEntity(e: JobEntity): JobState {
  return {
    jobId: e.JobId,
    stage: e.Stage as JobState["stage"],
    percent: Number(e.Percent) || 0,
    message: e.Message ?? "",
    counts: parseJson<Record<string, number>>(e.Counts, {}),
    startedAt: e.StartedAt,
    updatedAt: e.UpdatedAt,
    ...(e.CompletedAt ? { completedAt: e.CompletedAt } : {}),
    ...(e.ReportId ? { reportId: e.ReportId } : {}),
    ...(e.Error ? { error: parseJson<NonNullable<JobState["error"]>>(e.Error, { code: "failed", message: "" }) } : {}),
  };
}

export interface TableJobStoreOptions {
  /** https://<account>.table.core.windows.net/<table> (WW_JOB_TABLE_URL). */
  tableUrl: string;
  /** Bearer token for https://storage.azure.com/ (the managed identity). */
  getToken: () => Promise<string>;
  fetch?: typeof fetch;
  now?: () => Date;
}

/**
 * Azure Table storage over its REST API with `fetch` (no SDK): insert entity, update entity with
 * If-Match, get entity, delete entity and a filtered query. Authenticated
 * with a managed-identity token (Storage Table Data Contributor on the table).
 */
export class TableJobStore implements JobStore {
  private readonly base: string;
  private readonly doFetch: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly opts: TableJobStoreOptions) {
    this.base = opts.tableUrl.replace(/\/+$/, "");
    this.doFetch = opts.fetch ?? fetch;
    this.now = opts.now ?? (() => new Date());
  }

  private async request(path: string, init: { method: string; body?: unknown; headers?: Record<string, string> }): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${await this.opts.getToken()}`,
      "x-ms-version": TABLE_API_VERSION,
      "x-ms-date": this.now().toUTCString(),
      Accept: "application/json;odata=nometadata",
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    };
    const res = await this.doFetch(`${this.base}${path}`, {
      method: init.method,
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    return res;
  }

  private entityPath(userKey: string): string {
    return `(PartitionKey='${jobPartitionKey(userKey)}',RowKey='${ROW_KEY}')`;
  }

  /**
   * A new row is created with Insert Entity, which the service refuses (409) if the row already
   * exists; a finished or silent row is replaced with Update Entity conditioned on the ETag it was
   * read with (412 if another instance changed it first). Either refusal means another instance got
   * there first, so the row is read again.
   */
  async claim(userKey: string, state: JobState): Promise<JobState | undefined> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await this.read(userKey);
      if (current && isLive(current.state, this.now().getTime())) return current.state;
      const res = current
        ? await this.request(this.entityPath(userKey), { method: "PUT", body: toEntity(userKey, state), headers: { "If-Match": current.etag } })
        : await this.request("", { method: "POST", body: toEntity(userKey, state), headers: { Prefer: "return-no-content" } });
      if (res.ok) return undefined;
      // Changed (412) or deleted (404) since it was read, or created by another instance (409): look again.
      const raced = current ? res.status === 412 || res.status === 404 : res.status === 409;
      if (!raced) throw new Error(`Job progress couldn't be saved (Table storage ${res.status}).`);
    }
    throw new Error("Job progress couldn't be saved (the row kept changing).");
  }

  /** Replace the row only while it is still this job's, keeping a cancel request (If-Match on the ETag it was read with). */
  async update(userKey: string, state: JobState): Promise<WriteOutcome> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await this.read(userKey);
      if (!current || current.state.jobId !== state.jobId) return "gone";
      const res = await this.request(this.entityPath(userKey), {
        method: "PUT",
        body: toEntity(userKey, state, current.cancelRequested),
        headers: { "If-Match": current.etag },
      });
      if (res.ok) return current.cancelRequested ? "cancel-requested" : "written";
      if (res.status === 404) return "gone";
      if (res.status !== 412) throw new Error(`Job progress couldn't be saved (Table storage ${res.status}).`);
    }
    throw new Error("Job progress couldn't be saved (the row kept changing).");
  }

  async requestCancel(userKey: string, jobId: string): Promise<boolean> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await this.read(userKey);
      if (!current || current.state.jobId !== jobId || !isActiveStage(current.state)) return false;
      if (current.cancelRequested) return true;
      const res = await this.request(this.entityPath(userKey), { method: "PUT", body: toEntity(userKey, current.state, true), headers: { "If-Match": current.etag } });
      if (res.ok) return true;
      if (res.status === 404) return false;
      if (res.status !== 412) throw new Error(`Job progress couldn't be saved (Table storage ${res.status}).`);
    }
    throw new Error("Job progress couldn't be saved (the row kept changing).");
  }

  async get(userKey: string): Promise<JobState | undefined> {
    return (await this.read(userKey))?.state;
  }

  /** The row, its cancel flag and its ETag (from the header, or the body's odata.etag with minimal metadata). */
  private async read(userKey: string): Promise<{ state: JobState; etag: string; cancelRequested: boolean } | undefined> {
    const res = await this.request(this.entityPath(userKey), { method: "GET", headers: { Accept: "application/json;odata=minimalmetadata" } });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`Job progress couldn't be read (Table storage ${res.status}).`);
    const body = (await res.json()) as JobEntity & { "odata.etag"?: string };
    const etag = res.headers.get("ETag") ?? body["odata.etag"];
    if (!etag) throw new Error("Job progress couldn't be read (Table storage sent no ETag).");
    return { state: fromEntity(body), etag, cancelRequested: body.CancelRequested === true };
  }

  async delete(userKey: string): Promise<void> {
    const res = await this.request(this.entityPath(userKey), { method: "DELETE", headers: { "If-Match": "*" } });
    if (!res.ok && res.status !== 404) throw new Error(`Job progress couldn't be deleted (Table storage ${res.status}).`);
  }

  async activeCount(): Promise<number> {
    const now = this.now().getTime();
    const since = new Date(now - STALE_MS).toISOString();
    const filter = `UpdatedAt ge '${since}'`;
    let count = 0;
    let next: { pk?: string; rk?: string } | undefined = {};
    while (next) {
      const q = new URLSearchParams({ $filter: filter, $select: "Stage,UpdatedAt" });
      if (next.pk) q.set("NextPartitionKey", next.pk);
      if (next.rk) q.set("NextRowKey", next.rk);
      const res = await this.request(`()?${q.toString()}`, { method: "GET" });
      if (!res.ok) throw new Error(`Job progress couldn't be counted (Table storage ${res.status}).`);
      const page = (await res.json()) as { value?: Array<Pick<JobEntity, "Stage" | "UpdatedAt">> };
      count += (page.value ?? []).filter((e) => isRunningFresh({ stage: e.Stage as JobState["stage"], updatedAt: e.UpdatedAt }, now)).length;
      const pk = res.headers.get("x-ms-continuation-NextPartitionKey") ?? undefined;
      const rk = res.headers.get("x-ms-continuation-NextRowKey") ?? undefined;
      next = pk ? { pk, rk } : undefined;
    }
    return count;
  }
}

/** Table storage when WW_JOB_TABLE_URL is set (Organisation tier), memory otherwise. */
export function createJobStore(config: Pick<ServerConfig, "generation" | "managedIdentityClientId">): JobStore {
  const tableUrl = config.generation.tableUrl;
  if (!tableUrl) return new MemoryJobStore();
  return new TableJobStore({
    tableUrl,
    getToken: managedIdentityToken({ resource: "https://storage.azure.com/", ...(config.managedIdentityClientId ? { clientId: config.managedIdentityClientId } : {}) }),
  });
}
