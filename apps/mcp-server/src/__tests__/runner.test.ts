import { describe, expect, it } from "vitest";
import { fakeGraph, graphError, json, type Handler } from "@workwrapped/graph/testing/fake-graph";
import { calendarEvent } from "@workwrapped/graph/testing/fixtures";
import { UserPreferences } from "@workwrapped/schema";
import type { GenerationSettings } from "@workwrapped/pipeline";
import { isActive, JobManager, SOURCE_PROBLEM_MESSAGE, type JobState } from "../generation/jobs";
import { MemoryJobStore } from "../generation/job-store";
import { createJobRunner, SIGN_IN_EXPIRED } from "../generation/runner";
import { MemoryLedgerStore } from "../store";
import { OneDriveLedgerAdapter } from "../onedrive-store";
import { loadConfig } from "../config";
import { ALICE, testConfig } from "./helpers";
import type { Identity } from "../identity";

const TENANT = "aaaaaaaa-0000-0000-0000-000000000001";
const CLIENT = "cccccccc-0000-0000-0000-000000000003";
const SECRET = "test-link-secret-0123456789abcdef-0123456789";
const entraEnv = {
  WW_AUTH: "entra",
  WW_STORE: "memory",
  WW_ENTRA_TENANT_ID: TENANT,
  WW_ENTRA_CLIENT_ID: CLIENT,
  WW_ENTRA_CLIENT_SECRET: "dev-secret",
  WW_LINK_SECRET: SECRET,
  WW_PUBLIC_URL: "https://ww-mcp.example",
  WW_WEB_ORIGIN: "https://wrapped.example",
};
const USER: Identity = { ...ALICE, tenantId: TENANT, accessToken: "user-assertion" };
const settings: GenerationSettings = {
  period: { kind: "calendar-year", start: "2026-01-01", end: "2026-12-06", label: "2026" },
  contentAccess: "metadata-only",
  sources: ["calendar"],
};
const preferences = UserPreferences.parse({ userId: ALICE.userId });
const tick = () => new Promise((r) => setTimeout(r, 5));

/** Follow a job until it finishes, as get_generation_status does. */
async function finished(jobs: JobManager, key: string, jobId: string): Promise<JobState | undefined> {
  let state = await jobs.get(key, jobId);
  for (let i = 0; i < 100 && state && isActive(state); i++) state = await jobs.waitForChange(key, jobId, 10_000);
  return state;
}

/**
 * A Microsoft 365 tenant with a profile and a calendar, plus the Entra token endpoint. With
 * `assertionExpiresAt`, an on-behalf-of exchange of the caller's token is refused from then on
 * (as Entra refuses an expired assertion), while the refresh token from an earlier exchange still works.
 */
function tenant(opts: { calendar?: Handler; refresh?: "ok" | "invalid_grant"; clock?: { now: number }; assertionExpiresAt?: number } = {}) {
  const tokenRequests: URLSearchParams[] = [];
  const graph = fakeGraph([
    ["/me", () => json({ id: "me-id", displayName: "Alice Example", givenName: "Alice", mail: "alice@contoso.example", userPrincipalName: "alice@contoso.example" })],
    ["/me/mailboxSettings", () => json({ timeZone: "UTC", language: { locale: "en-GB" } })],
    ["/me/calendarView", opts.calendar ?? (() => json({ value: [calendarEvent("e1", "2026-03-03T08:00:00.0000000", "2026-03-03T09:00:00.0000000")] }))],
  ]);
  const tokenFetch = (async (_url: string, init: RequestInit) => {
    const body = new URLSearchParams(String(init.body));
    tokenRequests.push(body);
    if (body.get("grant_type") === "refresh_token" && opts.refresh === "invalid_grant") {
      return new Response(JSON.stringify({ error: "invalid_grant", error_codes: [700082] }), { status: 400 });
    }
    const expiredAssertion = opts.assertionExpiresAt !== undefined && opts.clock && opts.clock.now >= opts.assertionExpiresAt;
    if (body.get("grant_type") === "urn:ietf:params:oauth:grant-type:jwt-bearer" && expiredAssertion) {
      return new Response(JSON.stringify({ error: "invalid_grant", error_codes: [500133] }), { status: 400 });
    }
    return new Response(
      JSON.stringify({ access_token: `graph-token-${tokenRequests.length}`, refresh_token: `refresh-${tokenRequests.length}`, expires_in: 600, scope: body.get("scope") }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  return { graph, tokenFetch, tokenRequests };
}

describe("createJobRunner", () => {
  it("builds a demo story on the server, marks it builtOn 'server' and saves it to the caller's ledger", async () => {
    const config = testConfig({ WW_ALLOW_DEMO: "true" });
    const store = new MemoryLedgerStore();
    const runner = createJobRunner({ config, ledgerFor: (id) => store.forUser(id), now: () => new Date("2026-12-06T12:00:00Z") });
    const jobs = new JobManager();
    const { state } = await jobs.start("t1:alice", runner({ identity: ALICE, settings, preferences }));
    const done = await finished(jobs, "t1:alice", state.jobId);
    expect(done?.stage).toBe("complete");
    const saved = await store.forUser(ALICE).loadReport(done?.reportId);
    expect(saved?.builtOn).toBe("server");
    // The Intro says where the story was made, so it must be planned knowing it was the server.
    const intro = saved?.slides.find((s) => s.scene === "intro");
    expect((intro?.data as { builtOn?: string } | undefined)?.builtOn).toBe("server");
  });

  it("reads Microsoft 365 on behalf of the caller and keeps nothing but the saved story", async () => {
    const config = testConfig(entraEnv);
    const t = tenant();
    const store = new MemoryLedgerStore();
    const runner = createJobRunner({ config, ledgerFor: (id) => store.forUser(id), fetchImpl: t.graph.fetch, tokenFetch: t.tokenFetch, now: () => new Date("2026-12-06T12:00:00Z") });
    const jobs = new JobManager();
    const { state } = await jobs.start("t:alice", runner({ identity: USER, settings, preferences }));
    const done = await finished(jobs, "t:alice", state.jobId);
    expect(done).toMatchObject({ stage: "complete" });
    expect((await store.forUser(USER).loadReport(done?.reportId))?.builtOn).toBe("server");
    // One on-behalf-of exchange up front, asking for offline_access so the build can be renewed.
    expect(t.tokenRequests[0]?.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    expect(t.tokenRequests[0]?.get("assertion")).toBe("user-assertion");
    expect(t.tokenRequests[0]?.get("scope")?.split(" ")).toEqual(expect.arrayContaining(["offline_access", "https://graph.microsoft.com/Calendars.ReadBasic", "https://graph.microsoft.com/User.Read"]));
    expect(t.graph.paths().some((p) => p.includes("/me/calendarView"))).toBe(true);
    expect(JSON.stringify(done)).not.toMatch(/graph-token|refresh-|user-assertion/);
  });

  it("renews the Graph token from the cached exchange when the build outlives it", async () => {
    const clock = { now: Date.parse("2026-12-06T12:00:00Z") };
    const t = tenant({
      clock,
      calendar: (req) => {
        if (req.path.includes("page=2")) return json({ value: [calendarEvent("e2", "2026-04-03T08:00:00.0000000", "2026-04-03T09:00:00.0000000")] });
        clock.now += 15 * 60_000; // the first page took longer than the 10-minute token lasts
        return json({ value: [calendarEvent("e1", "2026-03-03T08:00:00.0000000", "2026-03-03T09:00:00.0000000")], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendarView?page=2" });
      },
    });
    const store = new MemoryLedgerStore();
    const runner = createJobRunner({ config: testConfig(entraEnv), ledgerFor: (id) => store.forUser(id), fetchImpl: t.graph.fetch, tokenFetch: t.tokenFetch, now: () => new Date(clock.now) });
    const jobs = new JobManager({ now: () => new Date(clock.now) });
    const { state } = await jobs.start("t:alice", runner({ identity: USER, settings, preferences }));
    const done = await finished(jobs, "t:alice", state.jobId);
    expect(done?.stage).toBe("complete");
    const refresh = t.tokenRequests.find((b) => b.get("grant_type") === "refresh_token");
    expect(refresh?.get("refresh_token")).toBe("refresh-1");
    expect(refresh?.get("client_secret")).toBe("dev-secret");
  });

  it("fails with 'start again' when the user's token can't be renewed", async () => {
    const clock = { now: Date.parse("2026-12-06T12:00:00Z") };
    const t = tenant({
      clock,
      refresh: "invalid_grant",
      calendar: (req) => {
        if (req.path.includes("page=2")) return json({ value: [] });
        clock.now += 15 * 60_000;
        return json({ value: [calendarEvent("e1", "2026-03-03T08:00:00.0000000", "2026-03-03T09:00:00.0000000")], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendarView?page=2" });
      },
    });
    const store = new MemoryLedgerStore();
    const runner = createJobRunner({ config: testConfig(entraEnv), ledgerFor: (id) => store.forUser(id), fetchImpl: t.graph.fetch, tokenFetch: t.tokenFetch, now: () => new Date(clock.now) });
    const jobs = new JobManager({ now: () => new Date(clock.now) });
    const { state } = await jobs.start("t:alice", runner({ identity: USER, settings, preferences }));
    const done = await finished(jobs, "t:alice", state.jobId);
    expect(done).toMatchObject({ stage: "failed", error: { code: "sign_in_expired", message: SIGN_IN_EXPIRED } });
    expect(SIGN_IN_EXPIRED).toBe("Your sign-in expired during the build. Start again.");
    expect(await store.forUser(USER).listReports()).toEqual([]);
  });

  it("exchanges the caller's token when the build is accepted, so a build that waits in the queue outlives it", async () => {
    const clock = { now: Date.parse("2026-12-06T12:00:00Z") };
    const t = tenant({ clock, assertionExpiresAt: clock.now + 60 * 60_000 });
    const store = new MemoryLedgerStore();
    const runner = createJobRunner({ config: testConfig(entraEnv), ledgerFor: (id) => store.forUser(id), fetchImpl: t.graph.fetch, tokenFetch: t.tokenFetch, now: () => new Date(clock.now) });
    const jobs = new JobManager({ now: () => new Date(clock.now) });
    // Someone else's build holds the only slot.
    let releaseOther!: () => void;
    await jobs.start("t:bob", () => new Promise((resolve) => (releaseOther = () => resolve({ reportId: "rpt_bob" }))));
    const { state } = await jobs.start("t:alice", runner({ identity: USER, settings, preferences }));
    expect(state.stage).toBe("queued");
    const exchanges = () => t.tokenRequests.filter((b) => b.get("grant_type") === "urn:ietf:params:oauth:grant-type:jwt-bearer");
    // Accepted: the on-behalf-of exchange (with offline_access, for renewal) is already done.
    expect(exchanges()).toHaveLength(1);
    expect(exchanges()[0]?.get("scope")?.split(" ")).toContain("offline_access");
    // The other build runs for 70 minutes: Alice's incoming token, and its 10-minute Graph token, expire meanwhile.
    clock.now += 70 * 60_000;
    releaseOther();
    const done = await finished(jobs, "t:alice", state.jobId);
    expect(done).toMatchObject({ stage: "complete" });
    expect(exchanges()).toHaveLength(1);
    expect(t.tokenRequests.some((b) => b.get("grant_type") === "refresh_token")).toBe(true);
    expect((await store.forUser(USER).loadReport(done?.reportId))?.builtOn).toBe("server");
  });

  it("keeps Microsoft Graph's error text out of job state and the stored row", async () => {
    const clock = { now: Date.parse("2026-12-06T12:00:00Z") };
    const t = tenant({
      calendar: () => {
        clock.now += 10_000; // long enough since the last write that the failure is written through
        return graphError(400, "BadRequest", "Couldn't read chat 19:meeting_Zm9vYmFy@thread.v2 shared with carol@fabrikam.example");
      },
    });
    /** Every state the job manager writes to the store. */
    class RecordingStore extends MemoryJobStore {
      readonly written: JobState[] = [];
      override async claim(userKey: string, state: JobState) {
        this.written.push(structuredClone(state));
        return super.claim(userKey, state);
      }
      override async update(userKey: string, state: JobState) {
        this.written.push(structuredClone(state));
        return super.update(userKey, state);
      }
    }
    const jobStore = new RecordingStore(() => new Date(clock.now));
    const store = new MemoryLedgerStore();
    const runner = createJobRunner({ config: testConfig(entraEnv), ledgerFor: (id) => store.forUser(id), fetchImpl: t.graph.fetch, tokenFetch: t.tokenFetch, now: () => new Date(clock.now) });
    const jobs = new JobManager({ store: jobStore, now: () => new Date(clock.now) });
    const { state } = await jobs.start("t:alice", runner({ identity: USER, settings, preferences }));
    const seen: Array<JobState | undefined> = [];
    let current = await jobs.get("t:alice", state.jobId);
    for (let i = 0; i < 100 && current && isActive(current); i++) {
      seen.push(current);
      current = await jobs.waitForChange("t:alice", state.jobId, 10_000);
    }
    seen.push(current);
    await tick();
    const everything = JSON.stringify([...jobStore.written, ...seen, await jobStore.get("t:alice")]);
    expect(everything).not.toContain("carol@fabrikam.example");
    expect(everything).not.toContain("19:meeting_Zm9vYmFy@thread.v2");
    // The source's failure did reach the store, as a fixed line.
    expect(jobStore.written.map((w) => w.message)).toContain(SOURCE_PROBLEM_MESSAGE);
  });

  it("cancelling stops the pipeline and saves nothing", async () => {
    let calendarSignal: AbortSignal | undefined;
    const t = tenant();
    // The calendar read never finishes on its own: only the job's AbortSignal ends it.
    const fetchImpl = (input: string, init: RequestInit = {}) => {
      if (input.includes("/me/calendarView")) {
        calendarSignal = init.signal ?? undefined;
        return new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true }));
      }
      return t.graph.fetch(input, init);
    };
    const store = new MemoryLedgerStore();
    const runner = createJobRunner({ config: testConfig(entraEnv), ledgerFor: (id) => store.forUser(id), fetchImpl, tokenFetch: t.tokenFetch, now: () => new Date("2026-12-06T12:00:00Z") });
    const jobs = new JobManager();
    const { state } = await jobs.start("t:alice", runner({ identity: USER, settings, preferences }));
    for (let i = 0; i < 200 && !calendarSignal; i++) await tick();
    expect(calendarSignal).toBeDefined();
    await jobs.cancel("t:alice", state.jobId);
    const done = await finished(jobs, "t:alice", state.jobId);
    expect(done?.stage).toBe("cancelled");
    expect(calendarSignal?.aborted).toBe(true);
    expect(await store.forUser(USER).listReports()).toEqual([]);
  });

  it("refuses to read real data without Entra sign-in", async () => {
    const store = new MemoryLedgerStore();
    const runner = createJobRunner({ config: testConfig({ WW_ALLOW_DEMO: "false" }), ledgerFor: (id) => store.forUser(id) });
    const jobs = new JobManager();
    const { state } = await jobs.start("t:alice", runner({ identity: ALICE, settings, preferences }));
    const done = await finished(jobs, "t:alice", state.jobId);
    expect(done).toMatchObject({ stage: "failed", error: { code: "failed" } });
  });
});

describe("server build configuration", () => {
  it("builds one story at a time by default and keeps finished jobs for 30 minutes", () => {
    expect(testConfig().generation).toEqual({ maxConcurrent: 1, jobTtlMinutes: 30 });
    expect(testConfig({ WW_MAX_CONCURRENT_JOBS: "4", WW_JOB_TTL_MINUTES: "10" }).generation).toEqual({ maxConcurrent: 4, jobTtlMinutes: 10 });
    expect(testConfig({ WW_MAX_CONCURRENT_JOBS: "nonsense" }).generation.maxConcurrent).toBe(1);
  });

  it("saves a server build to OneDrive with the build's own tokens, not a fresh exchange", async () => {
    const config = loadConfig(entraEnv);
    const asked: string[][] = [];
    const exchanged: string[] = [];
    const adapter = new OneDriveLedgerAdapter(config.entra!, () => ({
      getToken: async () => {
        exchanged.push("obo");
        return "obo-token";
      },
    }));
    const ledger = adapter.forUser(USER, {
      getToken: async (scopes) => {
        asked.push(scopes);
        throw new Error("stop here");
      },
    });
    await expect(ledger.listReports()).rejects.toThrow();
    expect(asked.length).toBeGreaterThan(0);
    expect(exchanged).toEqual([]);
  });
});
