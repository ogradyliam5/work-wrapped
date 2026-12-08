import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { managedIdentityToken } from "../auth/credential";
import { createJobStore, jobPartitionKey, MemoryJobStore, TableJobStore, type JobStore } from "../generation/job-store";
import { isActive, JobManager, type JobState, type JobTask } from "../generation/jobs";
import { testConfig } from "./helpers";

const TABLE = "https://wwjobs.table.core.windows.net/wwjobs";
const USER = "aaaaaaaa-0000-0000-0000-000000000001:dddddddd-0000-0000-0000-000000000004";

const state = (patch: Partial<JobState> = {}): JobState => ({
  jobId: "job_1",
  stage: "acquiring",
  percent: 40,
  message: "Reading Meetings (120 so far)",
  counts: { Meetings: 120 },
  startedAt: "2026-12-06T12:00:00.000Z",
  updatedAt: "2026-12-06T12:00:30.000Z",
  ...patch,
});

/**
 * The few Azure Table REST calls the store uses: insert-or-replace entity (PUT), get entity (GET),
 * delete entity (DELETE) and query with a single `$filter` comparison (GET ...()?$filter=).
 */
function fakeTable() {
  const rows = new Map<string, Record<string, unknown>>();
  const requests: Array<{ method: string; url: string; headers: Record<string, string>; body?: Record<string, unknown> }> = [];
  const key = (pk: string, rk: string) => `${pk}|${rk}`;
  const fetchImpl = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    requests.push({ method, url, headers, body });
    if (!headers.authorization?.startsWith("Bearer ")) return new Response("", { status: 403 });
    const entity = /\(PartitionKey='([^']*)',RowKey='([^']*)'\)$/.exec(new URL(url).pathname);
    if (entity) {
      const k = key(decodeURIComponent(entity[1]!), decodeURIComponent(entity[2]!));
      if (method === "PUT") {
        rows.set(k, { ...body, PartitionKey: decodeURIComponent(entity[1]!), RowKey: decodeURIComponent(entity[2]!) });
        return new Response(null, { status: 204 });
      }
      if (method === "DELETE") return rows.delete(k) ? new Response(null, { status: 204 }) : new Response("", { status: 404 });
      const row = rows.get(k);
      return row ? Response.json(row) : new Response(JSON.stringify({ "odata.error": { code: "ResourceNotFound" } }), { status: 404 });
    }
    if (method === "GET" && new URL(url).pathname.endsWith("()")) {
      const filter = new URL(url).searchParams.get("$filter") ?? "";
      const m = /^(\w+) (ge|eq) '([^']*)'$/.exec(filter);
      const value = (r: Record<string, unknown>) => String(r[m![1]!] ?? "");
      const hits = [...rows.values()].filter((r) => !m || (m[2] === "ge" ? value(r) >= m[3]! : value(r) === m[3]));
      return Response.json({ value: hits });
    }
    return new Response("", { status: 400 });
  }) as unknown as typeof fetch;
  return { rows, requests, fetchImpl };
}

const tableStore = (t: ReturnType<typeof fakeTable>, now = () => new Date("2026-12-06T12:01:00Z")) =>
  new TableJobStore({ tableUrl: TABLE, getToken: async () => "storage-token", fetch: t.fetchImpl, now });

describe("TableJobStore (Azure Table REST through fetch)", () => {
  it("keys rows by a hash of tid:oid, never the raw ids", async () => {
    const t = fakeTable();
    await tableStore(t).put(USER, state());
    const [row] = [...t.rows.values()];
    expect(row?.PartitionKey).toBe(jobPartitionKey(USER));
    expect(jobPartitionKey(USER)).toBe(createHash("sha256").update(`workwrapped-job:${USER}`).digest("hex"));
    const raw = JSON.stringify([...t.rows.values(), ...t.requests.map((r) => r.url)]);
    expect(raw).not.toContain("aaaaaaaa-0000");
    expect(raw).not.toContain("dddddddd-0000");
  });

  it("writes only job state: no settings, content or tokens", async () => {
    const t = fakeTable();
    await tableStore(t).put(USER, state({ error: { code: "consent_required", message: "Need permission", scopes: ["Mail.ReadBasic"] } }));
    const [row] = [...t.rows.values()];
    expect(Object.keys(row!).sort()).toEqual(["Counts", "Error", "JobId", "Message", "PartitionKey", "Percent", "RowKey", "Stage", "StartedAt", "UpdatedAt"]);
    expect(JSON.stringify(row)).not.toMatch(/token|assertion|settings|period/i);
    expect(t.requests[0]?.headers).toMatchObject({ authorization: "Bearer storage-token", "x-ms-version": expect.stringMatching(/^20\d\d-/) });
  });

  it("round-trips job state and answers undefined for someone with no job", async () => {
    const t = fakeTable();
    const store = tableStore(t);
    const s = state({ stage: "complete", percent: 100, reportId: "rpt_1", completedAt: "2026-12-06T12:02:00.000Z" });
    await store.put(USER, s);
    expect(await store.get(USER)).toEqual(s);
    expect(await store.get("other:user")).toBeUndefined();
    await store.delete(USER);
    expect(await store.get(USER)).toBeUndefined();
  });

  it("counts builds running anywhere, leaving out queued, finished and silent ones", async () => {
    const t = fakeTable();
    const store = tableStore(t, () => new Date("2026-12-06T12:05:00Z"));
    await store.put("t:a", state({ updatedAt: "2026-12-06T12:04:30.000Z" }));
    await store.put("t:b", state({ stage: "analysing", updatedAt: "2026-12-06T12:04:50.000Z" }));
    await store.put("t:c", state({ stage: "queued", updatedAt: "2026-12-06T12:04:50.000Z" }));
    await store.put("t:d", state({ stage: "complete", updatedAt: "2026-12-06T12:04:50.000Z" }));
    await store.put("t:e", state({ updatedAt: "2026-12-06T12:01:00.000Z" })); // silent for 4 minutes: its instance is gone
    expect(await store.activeCount()).toBe(2);
    const query = t.requests.find((r) => r.url.includes("()?"));
    expect(new URL(query!.url).searchParams.get("$filter")).toBe("UpdatedAt ge '2026-12-06T12:03:00.000Z'");
  });

  it("authenticates with a managed-identity token for Azure Storage", async () => {
    const calls: string[] = [];
    const msi = (async (url: URL | string) => {
      calls.push(String(url));
      return Response.json({ access_token: "storage-token", expires_on: String(Math.floor(Date.now() / 1000) + 3600) });
    }) as unknown as typeof fetch;
    const getToken = managedIdentityToken({ resource: "https://storage.azure.com/", clientId: "mi-client", env: { IDENTITY_ENDPOINT: "http://127.0.0.1:1/msi", IDENTITY_HEADER: "h" }, fetch: msi });
    expect(await getToken()).toBe("storage-token");
    expect(await getToken()).toBe("storage-token");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("resource=https%3A%2F%2Fstorage.azure.com%2F");
  });

  it("is used when WW_JOB_TABLE_URL is set, and memory otherwise", () => {
    expect(createJobStore(testConfig())).toBeInstanceOf(MemoryJobStore);
    const config = testConfig({ WW_JOB_TABLE_URL: `${TABLE}/`, WW_MAX_CONCURRENT_JOBS_TOTAL: "3" });
    expect(config.generation).toMatchObject({ tableUrl: TABLE, maxConcurrentTotal: 3 });
    expect(createJobStore(config)).toBeInstanceOf(TableJobStore);
    expect(testConfig().generation.maxConcurrentTotal).toBeUndefined();
  });
});

// ------------------------------------------------------------------ several instances, one store

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe("JobManager across instances (Organisation tier)", () => {
  function instances(opts: { total?: number; heartbeatMs?: number } = {}) {
    const clock = { now: Date.parse("2026-12-06T12:00:00Z") };
    const store = new MemoryJobStore(() => new Date(clock.now));
    const make = () => new JobManager({ store, now: () => new Date(clock.now), heartbeatMs: opts.heartbeatMs ?? 60_000, recheckMs: 10, maxConcurrentTotal: opts.total });
    return { store, clock, a: make(), b: make() };
  }

  it("answers a progress check on another instance from the store", async () => {
    const { a, b } = instances();
    const gate = deferred();
    const { state: started } = await a.start(USER, async ({ onProgress }) => {
      onProgress({ stage: "acquiring", percent: 30, message: "Reading Meetings (12 so far)", counts: { Meetings: 12 } });
      await gate.promise;
      return { reportId: "r" };
    });
    await tick();
    expect(await b.get(USER, started.jobId)).toMatchObject({ jobId: started.jobId, stage: "acquiring", percent: 30, counts: { Meetings: 12 } });
    gate.resolve();
  });

  it("says a build was interrupted when its instance has gone quiet for two minutes", async () => {
    const { a, b, clock } = instances();
    const { state: started } = await a.start(USER, () => new Promise(() => undefined)); // its instance restarts mid-build
    await tick();
    clock.now += 2 * 60_000 + 1000;
    const seen = await b.get(USER);
    expect(seen).toMatchObject({ jobId: started.jobId, stage: "failed", error: { code: "interrupted", message: "That build was interrupted. Start again." } });
    // ...and a new build can start instead of waiting on it forever.
    expect((await b.start(USER, async () => ({ reportId: "r2" }))).existing).toBe(false);
  });

  it("keeps one active build per person across instances", async () => {
    const { a, b } = instances();
    const gate = deferred();
    const first = await a.start(USER, async () => (await gate.promise, { reportId: "r" }));
    await tick();
    const second = await b.start(USER, async () => ({ reportId: "x" }));
    expect(second).toMatchObject({ existing: true, state: { jobId: first.state.jobId } });
    gate.resolve();
  });

  it("writes progress at least every heartbeat while a build runs", async () => {
    const { a, store, clock } = instances({ heartbeatMs: 20 });
    const gate = deferred();
    await a.start(USER, async () => (await gate.promise, { reportId: "r" }));
    await tick();
    const before = (await store.get(USER))?.updatedAt;
    clock.now += 25_000;
    await tick(60);
    expect((await store.get(USER))?.updatedAt).not.toBe(before);
    gate.resolve();
  });

  it("waits as queued while builds across instances are at WW_MAX_CONCURRENT_JOBS_TOTAL, then runs", async () => {
    const { a, b } = instances({ total: 1 });
    const gate = deferred();
    await a.start("t:first", async () => (await gate.promise, { reportId: "r1" }));
    await tick();
    let ran = false;
    const queued = await b.start("t:second", async () => ((ran = true), { reportId: "r2" }));
    await tick(40);
    expect(ran).toBe(false);
    expect(await b.get("t:second", queued.state.jobId)).toMatchObject({ stage: "queued", message: expect.stringMatching(/free slot/) });
    gate.resolve();
    for (let i = 0; i < 50 && !ran; i++) await tick(10);
    expect(ran).toBe(true);
  });

  it("long-polls a build running on another instance", async () => {
    const { a, b } = instances();
    let progress!: (p: number) => void;
    const gate = deferred();
    const task: JobTask = async ({ onProgress }) => {
      progress = (p) => onProgress({ stage: "acquiring", percent: p, message: `at ${p}` });
      await gate.promise;
      return { reportId: "r" };
    };
    const { state: started } = await a.start(USER, task);
    await tick();
    setTimeout(() => progress(55), 50);
    const seen = await b.waitForChange(USER, started.jobId, 3000);
    expect(seen?.percent).toBe(55);
    gate.resolve();
  });

  it("keeps the in-memory store as the default for one instance", async () => {
    const store: JobStore = new MemoryJobStore();
    const jobs = new JobManager({ store });
    const { state: s } = await jobs.start(USER, async () => ({ reportId: "r" }));
    for (let i = 0; i < 20 && isActive((await store.get(USER)) ?? s); i++) await tick();
    expect(await store.get(USER)).toMatchObject({ stage: "complete", reportId: "r" });
  });
});
