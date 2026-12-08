import { describe, expect, it } from "vitest";
import { WrappedSlide, type WrappedReport } from "@workwrapped/schema";
import { AuthenticationError } from "../identity";
import { verifyExportToken } from "../links";
import { ADAPTIVE_CARD_META_KEY, APP_META_KEY, PLAYER_META_KEY, runTool, type PlayerPayload } from "../tools";
import { MemoryLedgerStore, OutdatedReportError } from "../store";
import { ConsentRequiredError, qualifyScopes } from "../auth/obo";
import { JobManager, type JobState } from "../generation/jobs";
import { MemoryJobStore } from "../generation/job-store";
import { loadDemoReport } from "../demo";
import type { JobRunner } from "../generation/runner";
import { ALICE, BOB, harness, sc, seed, textOf, type Harness } from "./helpers";

const meta = (r: { _meta?: Record<string, unknown> }) => r._meta?.[PLAYER_META_KEY] as PlayerPayload | undefined;

describe("authentication", () => {
  it("rejects calls without a resolved identity", async () => {
    const h = harness();
    const tool = h.tools.get("get_wrapped_report")!;
    const result = await runTool(tool, {}, () => {
      throw new AuthenticationError();
    });
    expect(result.isError).toBe(true);
    expect(sc(result).authenticated).toBe(false);
    expect(textOf(result)).toMatch(/sign in/i);
  });
});

describe("no report yet", () => {
  it("status and report tools point to generation", async () => {
    const h = harness();
    const status = await h.call("get_wrapped_status", {});
    expect(sc(status).hasReport).toBe(false);
    expect(textOf(status)).toContain("https://wrapped.example/#/generate");
    const report = await h.call("get_wrapped_report", {});
    expect(report.isError).toBeFalsy();
    expect(sc(report).generateUrl).toBe("https://wrapped.example/#/generate");
  });
});

describe("cross-user isolation", () => {
  it("never exposes another user's report, even by id", async () => {
    const h = harness();
    await seed(h.store, ALICE, "rep_alice");
    for (const name of ["get_wrapped_report", "open_wrapped", "get_coverage_summary", "get_project_details", "request_report_export"]) {
      const r = await h.call(name, { reportId: "rep_alice" }, BOB);
      expect(r.isError, name).toBe(true);
      expect(JSON.stringify(r), name).not.toContain("Atlas");
    }
    const evidence = await h.call("get_achievement_evidence", { reportId: "rep_alice", eventId: "evt_atlas_live" }, BOB);
    expect(evidence.isError).toBe(true);
    const review = await h.call("save_user_review", { reportId: "rep_alice", eventId: "evt_atlas_live", action: "hide" }, BOB);
    expect(review.isError).toBe(true);
    const del = await h.call("delete_my_data", { reportId: "rep_alice", confirm: true }, BOB);
    expect(del.isError).toBe(true);
    // Alice's data is untouched.
    const own = await h.call("get_wrapped_report", {}, ALICE);
    expect(sc(own).reportId).toBe("rep_alice");
    expect((await h.store.forUser(ALICE).loadReport("rep_alice"))?.events.find((e) => e.id === "evt_atlas_live")?.reviewState).toBe("pending");
  });
});

describe("read tools", () => {
  it("summary has no excerpts, links or e-mail addresses", async () => {
    const h = harness();
    await seed(h.store, ALICE);
    const r = await h.call("get_wrapped_report", {});
    const s = sc<{ topProjects: { name: string }[]; topAchievements: { headline: string; eventId: string }[] }>(r);
    expect(s.topProjects[0]?.name).toBe("Atlas");
    expect(s.topAchievements[0]?.eventId).toBe("evt_atlas_live");
    const json = JSON.stringify(r);
    expect(json).not.toContain("went live for all EMEA customers this morning");
    expect(json).not.toContain("outlook.office.com");
    expect(json).not.toMatch(/@contoso\.example/);
    const card = r._meta?.[ADAPTIVE_CARD_META_KEY] as { type: string; actions: { url: string }[] };
    expect(card.type).toBe("AdaptiveCard");
    expect(card.actions[0]?.url).toBe("https://wrapped.example/#/report/rep_alice");
  });

  it("open_wrapped returns fallback text, compact structured content and the player payload in _meta", async () => {
    const h = harness();
    await seed(h.store, ALICE);
    const r = await h.call("open_wrapped", { startAt: "top-projects" });
    expect(textOf(r)).toContain("https://wrapped.example/#/report/rep_alice");
    const s = sc<{ scenes: unknown[]; startIndex: number }>(r);
    expect(s.scenes.length).toBeGreaterThan(3);
    expect(JSON.stringify(s)).not.toContain('"data"');
    const payload = meta(r)!;
    expect(payload.slides[payload.initialIndex]?.scene).toBe("top-projects");
    expect(WrappedSlide.array().safeParse(payload.slides).success).toBe(true);
    // Evidence travels as metadata only; excerpts are fetched on demand.
    expect(payload.evidence.length).toBeGreaterThan(0);
    expect(payload.evidence.every((e) => e.excerpt === undefined)).toBe(true);
  });

  it("get_wrapped_scene, project details, evidence and coverage", async () => {
    const h = harness();
    await seed(h.store, ALICE);
    const scene = await h.call("get_wrapped_scene", { scene: "meeting-marathon" });
    expect(textOf(scene)).toContain("412 hours");
    expect(meta(scene)?.slides).toHaveLength(1);
    const missing = await h.call("get_wrapped_scene", { scene: "themes" });
    expect(missing.isError).toBe(true);

    const project = await h.call("get_project_details", { name: "atlas" });
    expect(sc(project).name).toBe("Atlas");
    expect(sc(project).peakMonth).toBe("March");
    expect(JSON.stringify(project)).not.toContain("@contoso.example");

    const ev = await h.call("get_achievement_evidence", { achievementId: "ach_atlas" });
    const evs = sc<{ evidence: { excerpt?: string; link?: string }[] }>(ev);
    expect(evs.evidence).toHaveLength(2);
    expect(evs.evidence[0]?.excerpt).toContain("Atlas went live");

    const cov = await h.call("get_coverage_summary", {});
    expect(textOf(cov)).toContain("retention gap");
  });
});

describe("preferences", () => {
  it("persist, merge and apply display options immediately", async () => {
    const h = harness();
    await seed(h.store, ALICE);
    const before = meta(await h.call("open_wrapped", {}))!.slides.map((s) => s.scene);
    expect(before).toContain("work-style");

    const r = await h.call("update_report_preferences", { showArchetype: false, excludePeople: ["Sam Rivera"], sources: { "teams-chat": false } });
    expect(r.isError).toBeFalsy();
    expect(sc(r).appliesOnNextGeneration).toBe(true);
    await h.call("update_report_preferences", { excludePeople: ["sam rivera", "Jo Okafor"] });

    const prefs = await h.store.forUser(ALICE).loadPreferences();
    expect(prefs?.showArchetype).toBe(false);
    expect(prefs?.sources["teams-chat"]).toBe(false);
    expect(prefs?.sources["mail-sent"]).toBe(true);
    expect(prefs?.excludedPeople).toEqual(["Sam Rivera", "Jo Okafor"]);
    expect(await h.store.forUser(BOB).loadPreferences()).toBeUndefined();

    const after = meta(await h.call("open_wrapped", {}))!.slides.map((s) => s.scene);
    expect(after).not.toContain("work-style");
  });
});

describe("user review", () => {
  async function load(h: ReturnType<typeof harness>): Promise<WrappedReport> {
    return (await h.store.forUser(ALICE).loadReport("rep_alice"))!;
  }

  it("accept / edit / hide persist and bump the version", async () => {
    const h = harness();
    await seed(h.store, ALICE);
    await h.call("save_user_review", { eventId: "evt_cert", action: "accept" });
    expect((await load(h)).events.find((e) => e.id === "evt_cert")?.reviewState).toBe("accepted");

    const edit = await h.call("save_user_review", { eventId: "evt_billing_fix", action: "edit", edits: { title: "Rescued June billing" } });
    expect(edit.isError).toBeFalsy();
    let report = await load(h);
    expect(report.version).toBe(3);
    expect(report.events.find((e) => e.id === "evt_billing_fix")?.title).toBe("Rescued June billing");
    const moments = report.slides.find((s) => s.scene === "standout-moments");
    expect(JSON.stringify(moments)).toContain("Rescued June billing");

    const badEdit = await h.call("save_user_review", { eventId: "evt_billing_fix", action: "edit" });
    expect(badEdit.isError).toBe(true);

    const hide = await h.call("save_user_review", { eventId: "evt_billing_fix", action: "hide" });
    const payload = meta(hide)!;
    expect(JSON.stringify(payload.slides)).not.toContain("evt_billing_fix");
    report = await load(h);
    expect(report.events.find((e) => e.id === "evt_billing_fix")?.reviewState).toBe("hidden");
    const summary = sc<{ topAchievements: { eventId: string }[] }>(await h.call("get_wrapped_report", {}));
    expect(summary.topAchievements.map((a) => a.eventId)).not.toContain("evt_billing_fix");

    const unknown = await h.call("save_user_review", { eventId: "nope", action: "accept" });
    expect(unknown.isError).toBe(true);
  });

  it("choose-defining re-plans with the story planner when available", async () => {
    let plannedWith: WrappedReport | undefined;
    const h = harness({
      planner: async (report) => {
        plannedWith = report;
        return report.slides.filter((s) => s.scene !== "looking-ahead");
      },
    });
    await seed(h.store, ALICE);
    const r = await h.call("save_user_review", { eventId: "evt_savings", action: "choose-defining" });
    expect(sc(r).replanned).toBe(true);
    expect(plannedWith?.achievements.find((a) => a.rank === 1)?.eventId).toBe("evt_savings");
    expect((await load(h)).slides.some((s) => s.scene === "looking-ahead")).toBe(false);
  });

  it("choose-defining without a planner updates the defining scene in place", async () => {
    const h = harness();
    await seed(h.store, ALICE);
    const r = await h.call("save_user_review", { eventId: "evt_cert", action: "choose-defining" });
    expect(sc(r).replanned).toBe(false);
    const report = await load(h);
    const ach = report.achievements.find((a) => a.eventId === "evt_cert");
    expect(ach?.rank).toBe(1);
    expect(ach?.provenance).toBe("user");
    expect(report.achievements.map((a) => a.rank).sort()).toEqual([1, 2, 3, 4]);
    const defining = report.slides.find((s) => s.scene === "defining-achievement");
    expect(defining?.scene === "defining-achievement" && defining.data.moment.eventId).toBe("evt_cert");
    expect(defining?.scene === "defining-achievement" && defining.data.alternatives.map((a) => a.eventId)).toContain("evt_atlas_live");
  });
});

describe("export links", () => {
  it("are signed, user-bound, expire, and only include shareable slides", async () => {
    const h = harness();
    await seed(h.store, ALICE);
    const r = await h.call("request_report_export", { slideIds: ["s_intro", "s_recognition", "s_share", "s_summary"] });
    const s = sc<{ url: string; expiresAt: string; slideIds: string[] }>(r);
    expect(s.url.startsWith("https://wrapped.example/#/export/rep_alice?t=")).toBe(true);
    expect(s.slideIds).toEqual(["s_intro", "s_summary"]);
    expect(textOf(r)).toMatch(/15 minutes/);
    expect(r.content.some((c) => c.type === "resource" || c.type === "image")).toBe(false);

    const token = decodeURIComponent(s.url.split("?t=")[1]!);
    const now = h.clock.now.getTime();
    const ok = verifyExportToken(h.config.linkSecret, token, { userId: ALICE.userId, reportId: "rep_alice", now });
    expect(ok.ok && ok.payload.s).toEqual(["s_intro", "s_summary"]);
    expect(verifyExportToken(h.config.linkSecret, token, { userId: BOB.userId, now })).toEqual({ ok: false, reason: "wrong-user" });
    expect(verifyExportToken(h.config.linkSecret, token, { now: now + 14 * 60_000 }).ok).toBe(true);
    expect(verifyExportToken(h.config.linkSecret, token, { now: now + 16 * 60_000 })).toEqual({ ok: false, reason: "expired" });
    expect(verifyExportToken("another-secret-of-sufficient-length-xx", token, { now })).toEqual({ ok: false, reason: "bad-signature" });
    const [body, sig] = token.split(".");
    const tampered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), r: "rep_other" })).toString("base64url");
    expect(verifyExportToken(h.config.linkSecret, `${tampered}.${sig}`, { now })).toEqual({ ok: false, reason: "bad-signature" });
    expect(verifyExportToken(h.config.linkSecret, "garbage", { now })).toEqual({ ok: false, reason: "malformed" });
    // No personal data in the token payload.
    expect(Buffer.from(body!, "base64url").toString()).not.toContain(ALICE.userId);
  });

  it("honours a configured TTL", async () => {
    const h = harness({}, { WW_LINK_TTL_SECONDS: "120" });
    await seed(h.store, ALICE);
    const s = sc<{ expiresAt: string }>(await h.call("request_report_export", {}));
    expect(new Date(s.expiresAt).getTime() - h.clock.now.getTime()).toBe(120_000);
  });
});

describe("delete_my_data", () => {
  it("requires confirmation and deletes only the caller's data", async () => {
    const h = harness();
    await seed(h.store, ALICE, "rep_a1");
    await seed(h.store, ALICE, "rep_a2");
    await seed(h.store, BOB, "rep_b1");
    await h.call("update_report_preferences", { showLookingAhead: false });

    const unconfirmed = await h.call("delete_my_data", { confirm: false });
    expect(unconfirmed.isError).toBe(true);
    expect((await h.store.forUser(ALICE).listReports()).length).toBe(2);

    const one = await h.call("delete_my_data", { reportId: "rep_a1", confirm: true });
    expect(sc(one).reports).toBe(1);
    const all = await h.call("delete_my_data", { confirm: true });
    expect(sc(all)).toMatchObject({ deleted: true, reports: 1, preferences: true });
    expect(await h.store.forUser(ALICE).listReports()).toEqual([]);
    expect(await h.store.forUser(ALICE).loadPreferences()).toBeUndefined();
    expect((await h.store.forUser(BOB).listReports()).map((r) => r.reportId)).toEqual(["rep_b1"]);
  });
});

describe("generate_wrapped", () => {
  it("keeps the web-app link-out for real data when server builds are off", async () => {
    const h = harness({}, { WW_SERVER_BUILDS: "off" });
    const r = await h.call("generate_wrapped", { year: 2026 });
    expect(sc(r)).toMatchObject({ generated: false, generateUrl: "https://wrapped.example/#/generate?year=2026" });
    expect(await h.store.forUser(ALICE).listReports()).toEqual([]);
  });

  it("builds a synthetic demo only when demo is allowed, without clobbering reviews", async () => {
    const h = harness();
    const first = await h.call("generate_wrapped", { source: "demo", year: 2026 });
    expect(sc(first)).toMatchObject({ generated: true, synthetic: true });
    const again = await h.call("generate_wrapped", { source: "demo", year: 2026 });
    expect(sc(again)).toMatchObject({ generated: false, exists: true });
    const replaced = await h.call("generate_wrapped", { source: "demo", year: 2026, replace: true });
    expect(sc(replaced).generated).toBe(true);

    const prod = harness({}, { WW_ALLOW_DEMO: "false" });
    const denied = await prod.call("generate_wrapped", { source: "demo" });
    expect(denied.isError).toBe(true);
    expect(await prod.store.forUser(ALICE).listReports()).toEqual([]);
  });
});

describe("outdated saved stories", () => {
  it("asks the person to build again when their saved story no longer loads", async () => {
    const inner = new MemoryLedgerStore();
    const store = {
      kind: "memory",
      forUser: (id: Parameters<MemoryLedgerStore["forUser"]>[0]) => ({ ...inner.forUser(id), loadReport: async () => Promise.reject(new OutdatedReportError("rep_old")) }),
    };
    const h = harness({ store });
    const r = await h.call("open_wrapped", { reportId: "rep_old" });
    expect(textOf(r)).toMatch(/made by an older version of WorkWrapped\. Build it again to see it\./);
  });
});


// ------------------------------------------------------------------ server builds (Copilot add-on)

/** Follow a job until it finishes, as Copilot does with waitSeconds. */
async function untilDone(h: Harness, jobId: string): Promise<JobState> {
  for (let i = 0; i < 50; i++) {
    const r = await h.call("get_generation_status", { jobId, waitSeconds: 1 });
    const job = sc<{ job: JobState }>(r).job;
    if (!["queued", "connecting", "acquiring", "analysing", "saving"].includes(job.stage)) return job;
  }
  throw new Error("job did not finish");
}

/** A runner whose build waits for `release` and records the signal it was given. */
function gatedRunner() {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const seen: { signal?: AbortSignal; saved: boolean } = { saved: false };
  const runner: JobRunner = () => async ({ signal }) => {
    seen.signal = signal;
    await Promise.race([gate, new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }))]);
    seen.saved = true;
    return { reportId: "rep_gated" };
  };
  return { runner, release, seen };
}

describe("start_generation, get_generation_status and cancel_generation", () => {
  it("builds a story on the server (demo runner), reports progress and plays it", async () => {
    const h = harness({ planner: undefined }, { WW_ALLOW_DEMO: "true" });
    const started = await h.call("start_generation", { period: { preset: "last-6-months", name: "H2 review" }, sources: ["calendar", "mail-sent"] });
    expect(sc(started)).toMatchObject({ started: true, job: { jobId: expect.stringMatching(/^job_/) } });
    expect(started._meta?.[APP_META_KEY]).toMatchObject({ view: "progress" });
    expect(textOf(started)).toMatch(/H2 review/);
    expect(textOf(started)).toMatch(/metadata only/);
    const job = await untilDone(h, sc<{ job: JobState }>(started).job.jobId);
    expect(job).toMatchObject({ stage: "complete", percent: 100 });
    const report = await h.store.forUser(ALICE).loadReport(job.reportId);
    expect(report?.builtOn).toBe("server");
    expect(report?.period.label).toBe("H2 review");
    const status = await h.call("get_generation_status", {});
    expect(textOf(status)).toMatch(/open_wrapped/);
    const open = await h.call("open_wrapped", { reportId: job.reportId });
    expect(meta(open)?.reportId).toBe(job.reportId);
  });

  it("refuses an impossible period and starts nothing", async () => {
    const h = harness({}, { WW_ALLOW_DEMO: "true" });
    const r = await h.call("start_generation", { period: { from: "2026-08-31", to: "2026-03-01" } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/before the start/);
    expect(sc(await h.call("get_generation_status", {})).found).toBe(false);
  });

  it("returns the same job to a second start from the same person, and says so", async () => {
    const g = gatedRunner();
    const h = harness({ runner: g.runner }, { WW_ALLOW_DEMO: "true" });
    const first = await h.call("start_generation", {});
    const second = await h.call("start_generation", { period: { year: 2025 } });
    expect(sc(second)).toMatchObject({ started: false, alreadyRunning: true });
    expect(sc<{ job: JobState }>(second).job.jobId).toBe(sc<{ job: JobState }>(first).job.jobId);
    expect(textOf(second)).toMatch(/already being built/);
    g.release();
  });

  it("long-polls for up to waitSeconds and returns early on a change", async () => {
    const g = gatedRunner();
    const h = harness({ runner: g.runner }, { WW_ALLOW_DEMO: "true" });
    const { job } = sc<{ job: JobState }>(await h.call("start_generation", {}));
    const t0 = Date.now();
    setTimeout(g.release, 100);
    const r = await h.call("get_generation_status", { jobId: job.jobId, waitSeconds: 20 });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(sc(r)).toMatchObject({ found: true });
    expect(h.tools.get("get_generation_status")!.inputSchema.safeParse({ waitSeconds: 21 }).success).toBe(false);
  });

  it("cancelling stops the build through its AbortSignal and saves nothing", async () => {
    const g = gatedRunner();
    const h = harness({ runner: g.runner }, { WW_ALLOW_DEMO: "true" });
    const { job } = sc<{ job: JobState }>(await h.call("start_generation", {}));
    await new Promise((r) => setTimeout(r, 5));
    const cancelled = await h.call("cancel_generation", {});
    expect(textOf(cancelled)).toMatch(/Nothing .*saved/);
    expect(g.seen.signal?.aborted).toBe(true);
    expect((await untilDone(h, job.jobId)).stage).toBe("cancelled");
    expect(g.seen.saved).toBe(false);
    expect(await h.store.forUser(ALICE).listReports()).toEqual([]);
    const nothing = await h.call("cancel_generation", {});
    expect(textOf(nothing)).toMatch(/already cancelled|Nothing is running/);
  });

  it("keeps each person's builds apart", async () => {
    const g = gatedRunner();
    const h = harness({ runner: g.runner }, { WW_ALLOW_DEMO: "true" });
    const { job } = sc<{ job: JobState }>(await h.call("start_generation", {}, ALICE));
    expect(sc(await h.call("get_generation_status", { jobId: job.jobId }, BOB)).found).toBe(false);
    expect(sc(await h.call("cancel_generation", { jobId: job.jobId }, BOB)).found).toBe(false);
    expect(g.seen.signal?.aborted).toBeFalsy();
    g.release();
  });

  it("asks for consent with a link to #/connect listing exactly the missing scopes, and starts nothing", async () => {
    const granted = new Set(qualifyScopes(["User.Read", "MailboxSettings.Read", "Calendars.ReadBasic"]));
    const asked: string[][] = [];
    const graphTokens = () => ({
      getToken: async (scopes: string[]) => {
        asked.push(scopes);
        const missing = qualifyScopes(scopes).filter((s) => !granted.has(s));
        if (missing.length) throw new ConsentRequiredError(qualifyScopes(scopes));
        return "token";
      },
    });
    let ran = false;
    const runner: JobRunner = () => async () => ((ran = true), { reportId: "x" });
    const h = harness({ runner, graphTokens }, { WW_ALLOW_DEMO: "false" });
    const r = await h.call("start_generation", { sources: ["calendar", "mail-sent", "teams-chat"] });
    expect(r.isError).toBeFalsy();
    const url = sc<{ consentUrl: string }>(r).consentUrl;
    expect(url.startsWith("https://wrapped.example/#/connect?scopes=")).toBe(true);
    expect(new URLSearchParams(url.split("?")[1]).get("scopes")!.split(" ").sort()).toEqual(["Chat.Read", "Mail.ReadBasic"]);
    expect(sc(r)).toMatchObject({ consentRequired: true, started: false, scopes: ["Chat.Read", "Mail.ReadBasic"] });
    expect(textOf(r).split("\n")[0]).toMatch(/permission/i);
    expect(r._meta?.[APP_META_KEY]).toMatchObject({ view: "consent", consent: { url } });
    expect(sc(await h.call("get_generation_status", {})).found).toBe(false);
    expect(ran).toBe(false);
  });

  it("answers with the consent link, and starts nothing, when the build's own exchange is refused on acceptance", async () => {
    const graphTokens = () => ({ getToken: async () => "token" });
    let ran = false;
    const runner: JobRunner = () =>
      Object.assign(async () => ((ran = true), { reportId: "x" }), {
        accept: async () => {
          throw new ConsentRequiredError(qualifyScopes(["Calendars.ReadBasic"]));
        },
      });
    const h = harness({ runner, graphTokens }, { WW_ALLOW_DEMO: "false" });
    const r = await h.call("start_generation", { sources: ["calendar"] });
    expect(sc(r)).toMatchObject({ consentRequired: true, started: false, scopes: ["Calendars.ReadBasic"] });
    expect(sc<{ consentUrl: string }>(r).consentUrl).toMatch(/#\/connect\?scopes=/);
    expect(sc(await h.call("get_generation_status", {})).found).toBe(false);
    expect(ran).toBe(false);
  });

  it("never asks up front for a permission only an administrator can grant", async () => {
    const asked: string[] = [];
    const graphTokens = () => ({ getToken: async (scopes: string[]) => (asked.push(...scopes), "token") });
    const g = gatedRunner();
    const h = harness({ runner: g.runner, graphTokens }, { WW_ALLOW_DEMO: "false" });
    await h.call("start_generation", { sources: ["teams-channel", "calendar"] });
    expect(asked.join(" ")).not.toContain("ChannelMessage.Read.All");
    g.release();
  });

  it("generate_wrapped for Microsoft 365 starts a server build of the calendar year", async () => {
    const g = gatedRunner();
    const h = harness({ runner: g.runner }, { WW_ALLOW_DEMO: "true" });
    const r = await h.call("generate_wrapped", { year: 2025 });
    expect(sc(r)).toMatchObject({ started: true, job: { stage: expect.any(String) } });
    expect(textOf(r)).toMatch(/2025/);
    g.release();
  });

  it("leaves the generation tools out and keeps the link-out when WW_SERVER_BUILDS=off", async () => {
    const h = harness({}, { WW_SERVER_BUILDS: "off" });
    for (const name of ["start_generation", "get_generation_status", "cancel_generation"]) expect(h.tools.has(name), name).toBe(false);
    const r = await h.call("generate_wrapped", {});
    expect(sc(r)).toMatchObject({ generated: false, reason: "generation-runs-in-browser" });
  });

  it("every tool declares an output schema and a description under 1,024 characters", () => {
    const h = harness();
    for (const [name, tool] of h.tools) {
      expect(tool.outputSchema, name).toBeDefined();
      expect(tool.description.length, name).toBeLessThan(1024);
    }
  });

  it("delete_my_data with everything cancels a build in progress", async () => {
    const g = gatedRunner();
    const jobs = new JobManager();
    const h = harness({ runner: g.runner, jobs }, { WW_ALLOW_DEMO: "true" });
    await h.call("start_generation", {});
    await new Promise((r) => setTimeout(r, 5));
    await h.call("delete_my_data", { confirm: true });
    expect(g.seen.signal?.aborted).toBe(true);
    expect(sc(await h.call("get_generation_status", {})).found).toBe(false);
  });
});

describe("open_wrapped without a story (MCP App setup and progress views)", () => {
  it("offers the setup view when server builds are on", async () => {
    const h = harness({}, { WW_ALLOW_DEMO: "true" });
    const r = await h.call("open_wrapped", {});
    expect(sc(r)).toMatchObject({ view: "setup", hasReport: false });
    expect(r._meta?.[APP_META_KEY]).toEqual({ view: "setup", setup: { today: "2026-12-06", detail: "metadata-only", hasReport: false } });
    expect(textOf(r)).toMatch(/build/i);
  });

  it("shows the build in progress instead of the setup view", async () => {
    const g = gatedRunner();
    const h = harness({ runner: g.runner }, { WW_ALLOW_DEMO: "true" });
    await h.call("start_generation", {});
    const r = await h.call("open_wrapped", {});
    expect(sc(r)).toMatchObject({ view: "progress" });
    expect(r._meta?.[APP_META_KEY]).toMatchObject({ view: "progress", job: { jobId: expect.any(String) } });
    g.release();
  });

  it("keeps the plain link-out when server builds are off", async () => {
    const h = harness({}, { WW_SERVER_BUILDS: "off" });
    const r = await h.call("open_wrapped", {});
    expect(sc(r)).toMatchObject({ hasReport: false, generateUrl: "https://wrapped.example/#/generate" });
    expect(r._meta?.[APP_META_KEY]).toBeUndefined();
  });
});

describe("builds across instances (Organisation tier)", () => {
  it("delete_my_data on another instance asks the build to stop, and says it can't confirm it from there", async () => {
    const jobStore = new MemoryJobStore();
    const g = gatedRunner();
    const a = harness({ runner: g.runner, jobs: new JobManager({ store: jobStore, heartbeatMs: 20 }) }, { WW_ALLOW_DEMO: "true" });
    const b = harness({ store: a.store, jobStore }, { WW_ALLOW_DEMO: "true" });
    await a.call("start_generation", {});
    await new Promise((r) => setTimeout(r, 5));
    const r = await b.call("delete_my_data", { confirm: true });
    expect(sc(r)).toMatchObject({ deleted: true, jobsForgotten: 1, buildStopConfirmed: false });
    expect(textOf(r)).not.toMatch(/stopped/);
    expect(textOf(r)).toMatch(/asked it to stop/);
    expect(textOf(r)).toMatch(/can't confirm/);
    for (let i = 0; i < 50 && !g.seen.signal?.aborted; i++) await new Promise((res) => setTimeout(res, 10));
    expect(g.seen.signal?.aborted).toBe(true);
    expect(g.seen.saved).toBe(false);
  });

  it("cancelling while the story is already being saved says it may still finish, and reports it complete once saved", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const runner: JobRunner = () => async ({ onProgress }) => {
      onProgress({ stage: "saving", percent: 92, message: "Saving your story" });
      await gate;
      return { reportId: "rep_saved" };
    };
    const h = harness({ runner }, { WW_ALLOW_DEMO: "true" });
    const { job } = sc<{ job: JobState }>(await h.call("start_generation", {}));
    await new Promise((r) => setTimeout(r, 5));
    const cancelled = await h.call("cancel_generation", {});
    expect(textOf(cancelled)).not.toMatch(/Nothing will be saved/);
    expect(textOf(cancelled)).toMatch(/already being saved/);
    release();
    expect(await untilDone(h, job.jobId)).toMatchObject({ stage: "complete", reportId: "rep_saved" });
  });

  it("answers 'that build was interrupted, start again' after the building instance restarts", async () => {
    const clock = { now: new Date("2026-12-06T12:00:00Z") };
    const jobStore = new MemoryJobStore(() => clock.now);
    const never: JobRunner = () => () => new Promise(() => undefined);
    const a = harness({ runner: never, jobStore, now: () => clock.now }, { WW_ALLOW_DEMO: "true" });
    const b = harness({ runner: never, jobStore, now: () => clock.now }, { WW_ALLOW_DEMO: "true" });
    const started = sc<{ job: JobState }>(await a.call("start_generation", {})).job;
    // Another instance answers from the shared store while the build is alive...
    expect(sc(await b.call("get_generation_status", {}))).toMatchObject({ found: true, job: { jobId: started.jobId } });
    const cancel = await b.call("cancel_generation", {});
    expect(textOf(cancel)).toMatch(/another/i);
    // ...and once it has been silent for over two minutes (its instance restarted), says so instead of "not found".
    clock.now = new Date(clock.now.getTime() + 3 * 60_000);
    const r = await b.call("get_generation_status", { jobId: started.jobId });
    expect(sc(r)).toMatchObject({ found: true, job: { stage: "failed", error: { code: "interrupted" } } });
    expect(textOf(r)).toMatch(/That build was interrupted\. Start again\./);
    expect(sc(await b.call("start_generation", {}))).toMatchObject({ started: true });
  });
});

// ------------------------------------------------------------------ review and editing (ported from the agent)

describe("review and editing tools", () => {
  /** A full synthetic story for Alice, as a server build would save it. */
  async function withDemo() {
    const h = harness();
    const { report } = await loadDemoReport({ year: 2026 });
    await h.store.forUser(ALICE).saveReport(report);
    return { h, report };
  }

  it("renames, merges and hides projects without changing any metric", async () => {
    const { h, report: before } = await withDemo();
    const [a, b] = before.projects.filter((p) => p.status !== "hidden" && p.status !== "merged");
    expect(a && b).toBeTruthy();
    const renamed = await h.call("edit_projects", { action: "rename", projectId: a!.id, name: "Project Lighthouse" });
    expect(meta(renamed)?.slides.length).toBeGreaterThan(0);
    let after = (await h.store.forUser(ALICE).loadReport())!;
    expect(after.projects.find((p) => p.id === a!.id)?.name).toBe("Project Lighthouse");
    expect(after.version).toBe(before.version + 1);
    await h.call("edit_projects", { action: "merge", projectId: a!.id, mergeProjectIds: [b!.id] });
    after = (await h.store.forUser(ALICE).loadReport())!;
    expect(after.projects.find((p) => p.id === b!.id)?.status).toBe("merged");
    await h.call("edit_projects", { action: "hide", projectId: a!.id });
    after = (await h.store.forUser(ALICE).loadReport())!;
    expect(after.projects.find((p) => p.id === a!.id)?.status).toBe("hidden");
    await h.call("edit_projects", { action: "unhide", projectId: a!.id });
    after = (await h.store.forUser(ALICE).loadReport())!;
    expect(after.projects.find((p) => p.id === a!.id)?.status).not.toBe("hidden");
    expect(after.metrics).toEqual(before.metrics);
    expect((await h.call("edit_projects", { action: "rename", projectId: "nope", name: "X y" })).isError).toBe(true);
    expect((await h.call("edit_projects", { action: "merge", projectId: a!.id, mergeProjectIds: ["nope"] })).isError).toBe(true);
  });

  it("excludes a person from every people scene and remembers it", async () => {
    const { h, report } = await withDemo();
    const circle = report.slides.find((s) => s.scene === "circle");
    const id = circle?.scene === "circle" ? circle.data.nodes[0]!.id : report.collaborators[0]!.id;
    const person = report.collaborators.find((c) => c.id === id)!;
    const r = await h.call("exclude_person", { person: person.displayName });
    expect(textOf(r)).toContain(person.displayName);
    for (const s of meta(r)!.slides.filter((x) => ["circle", "connections", "new-connections"].includes(x.scene))) {
      expect(JSON.stringify(s.data)).not.toContain(`"${person.id}"`);
    }
    expect((await h.store.forUser(ALICE).loadPreferences())?.excludedPeople).toContain(person.id);
    const open = await h.call("open_wrapped", {});
    for (const s of meta(open)!.slides.filter((x) => ["circle", "connections", "new-connections"].includes(x.scene))) {
      expect(JSON.stringify(s.data)).not.toContain(`"${person.id}"`);
    }
    await h.call("exclude_person", { person: person.id, exclude: false });
    expect((await h.store.forUser(ALICE).loadPreferences())?.excludedPeople).not.toContain(person.id);
    expect((await h.call("exclude_person", { person: "Nobody Atall" })).isError).toBe(true);
  });

  it("applies Copilot's wording through validatePatch, but never numbers or invented achievements", async () => {
    const { h, report: before } = await withDemo();
    const ok = await h.call("apply_story_patch", { operations: [{ op: "set-narrative", section: "year-summary", text: "A year of steady delivery." }] });
    expect(sc(ok)).toMatchObject({ accepted: true, operations: 1 });
    const after = (await h.store.forUser(ALICE).loadReport())!;
    expect(after.narrative.yearSummary).toMatchObject({ text: "A year of steady delivery.", provider: "copilot-orchestrator", provenance: "included-ai" });
    expect(after.metrics).toEqual(before.metrics);
    expect(after.version).toBeGreaterThan(before.version);

    const invent = await h.call("apply_story_patch", { operations: [{ op: "add-event", event: {}, rationale: "x" }] });
    expect(invent.isError).toBe(true);
    const eventId = after.events[0]!.id;
    const redate = await h.call("apply_story_patch", { operations: [{ op: "update-event", eventId, changes: { date: "2026-01-01T00:00:00Z" } }] });
    expect(redate.isError).toBe(true);
    const unknown = await h.call("apply_story_patch", { operations: [{ op: "reject-event", eventId: "evt_missing", reason: "no" }] });
    expect(unknown.isError).toBe(true);
    expect((await h.store.forUser(ALICE).loadReport())!.version).toBe(after.version);
  });
});
