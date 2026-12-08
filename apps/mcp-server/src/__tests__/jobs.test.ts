import { describe, expect, it } from "vitest";
import { FAILED_MESSAGE, isActive, JobFailure, JobManager, type JobState, type JobTask } from "../generation/jobs";
import { MemoryJobStore } from "../generation/job-store";

const deferred = <T = void>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const tick = () => new Promise((r) => setTimeout(r, 5));

/** Follow a job until it finishes. */
async function finished(jobs: JobManager, key: string, jobId: string): Promise<JobState | undefined> {
  let state = await jobs.get(key, jobId);
  for (let i = 0; i < 100 && state && isActive(state); i++) state = await jobs.waitForChange(key, jobId, 1000);
  return state;
}

describe("JobManager", () => {
  it("starts a job and reports it complete with the report id", async () => {
    const jobs = new JobManager();
    const { state, existing } = await jobs.start("t:u1", async () => ({ reportId: "rpt_1" }));
    expect(existing).toBe(false);
    expect(state.jobId).toMatch(/^job_/);
    const done = await jobs.waitForChange("t:u1", state.jobId, 1000);
    expect(done).toMatchObject({ stage: "complete", percent: 100, reportId: "rpt_1" });
  });

  it("never reports progress going backwards or 100% before completion", async () => {
    const jobs = new JobManager();
    const gate = deferred();
    const { state } = await jobs.start("t:u1", async ({ onProgress }) => {
      onProgress({ stage: "acquiring", percent: 40, message: "a" });
      onProgress({ stage: "acquiring", percent: 20, message: "b" });
      onProgress({ stage: "analysing", percent: 100, message: "c", counts: { Meetings: 3 } });
      await gate.promise;
      return { reportId: "rpt_1" };
    });
    await tick();
    expect(await jobs.get("t:u1", state.jobId)).toMatchObject({ stage: "analysing", percent: 99, counts: { Meetings: 3 } });
    gate.resolve();
    expect(await jobs.waitForChange("t:u1", state.jobId, 1000)).toMatchObject({ stage: "complete", percent: 100 });
  });

  it("keeps one active job per person: a second start returns the running job and says so", async () => {
    const jobs = new JobManager({ maxConcurrent: 2 });
    const gate = deferred();
    let runs = 0;
    const task: JobTask = async () => {
      runs++;
      await gate.promise;
      return { reportId: "r" };
    };
    const first = await jobs.start("t:u1", task);
    const second = await jobs.start("t:u1", task);
    expect(second.existing).toBe(true);
    expect(second.state.jobId).toBe(first.state.jobId);
    // Another person is not deduplicated against the first.
    const other = await jobs.start("t:u2", task);
    expect(other.existing).toBe(false);
    await tick();
    expect(runs).toBe(2);
    gate.resolve();
  });

  it("keeps one active job per person when two starts race over a slow store", async () => {
    /** Reads take a network round trip and return the row as it was when the read was sent. */
    class SlowStore extends MemoryJobStore {
      override async get(userKey: string) {
        const row = await super.get(userKey);
        await new Promise((r) => setTimeout(r, 20));
        return row;
      }
    }
    const jobs = new JobManager({ store: new SlowStore(), maxConcurrent: 4 });
    const gate = deferred();
    let runs = 0;
    const task: JobTask = async () => {
      runs++;
      await gate.promise;
      return { reportId: "r" };
    };
    const [a, b] = await Promise.all([jobs.start("t:u1", task), jobs.start("t:u1", task)]);
    expect(b.state.jobId).toBe(a.state.jobId);
    expect([a.existing, b.existing].sort()).toEqual([false, true]);
    await tick();
    expect(runs).toBe(1);
    gate.resolve();
  });

  it("writes a job's states to the store in order, so the last one written is the last one", async () => {
    /** An early progress write is slow and the final one fast: sent unordered, the early one lands last. */
    class VariableLatencyStore extends MemoryJobStore {
      override async update(userKey: string, state: JobState) {
        await new Promise((r) => setTimeout(r, isActive(state) ? 40 : 0));
        return super.update(userKey, state);
      }
    }
    const store = new VariableLatencyStore();
    const jobs = new JobManager({ store });
    const { state } = await jobs.start("t:u1", async ({ onProgress }) => {
      onProgress({ stage: "acquiring", percent: 10, message: "Reading Meetings (3 so far)" });
      return { reportId: "r" };
    });
    expect(await finished(jobs, "t:u1", state.jobId)).toMatchObject({ stage: "complete" });
    await new Promise((r) => setTimeout(r, 200));
    expect(await store.get("t:u1")).toMatchObject({ jobId: state.jobId, stage: "complete", reportId: "r" });
  });

  it("queues beyond maxConcurrent (default 1) and runs in order", async () => {
    const jobs = new JobManager();
    const a = deferred();
    const first = (await jobs.start("t:u1", async () => (await a.promise, { reportId: "r1" }))).state;
    const second = (await jobs.start("t:u2", async () => ({ reportId: "r2" }))).state;
    await tick();
    expect(await jobs.get("t:u2", second.jobId)).toMatchObject({ stage: "queued", message: expect.stringMatching(/Waiting for a free slot/) });
    expect(jobs.activeCount).toBe(1);
    a.resolve();
    await jobs.waitForChange("t:u1", first.jobId, 1000);
    await tick();
    expect((await jobs.get("t:u2", second.jobId))?.stage).toBe("complete");
  });

  it("accepts a build before it can wait in the queue, and releases it once when it ends", async () => {
    const jobs = new JobManager();
    const a = deferred();
    await jobs.start("t:u1", async () => (await a.promise, { reportId: "r1" }));
    const events: string[] = [];
    const task: JobTask = Object.assign(async () => (events.push("run"), { reportId: "r2" }), {
      accept: async () => void events.push("accept"),
      dispose: () => void events.push("dispose"),
    });
    const { state } = await jobs.start("t:u2", task);
    expect(state.stage).toBe("queued");
    expect(events).toEqual(["accept"]);
    a.resolve();
    expect(await finished(jobs, "t:u2", state.jobId)).toMatchObject({ stage: "complete" });
    expect(events).toEqual(["accept", "run", "dispose"]);
  });

  it("releases a queued build that is cancelled without running it", async () => {
    const jobs = new JobManager();
    const a = deferred();
    await jobs.start("t:u1", async () => (await a.promise, { reportId: "r1" }));
    const events: string[] = [];
    const task: JobTask = Object.assign(async () => (events.push("run"), { reportId: "r2" }), {
      accept: async () => void events.push("accept"),
      dispose: () => void events.push("dispose"),
    });
    const { state } = await jobs.start("t:u2", task);
    await jobs.cancel("t:u2", state.jobId);
    a.resolve();
    await tick();
    expect(events).toEqual(["accept", "dispose"]);
  });

  it("starts nothing when a build can't be accepted", async () => {
    const jobs = new JobManager();
    const disposed: boolean[] = [];
    const task: JobTask = Object.assign(async () => ({ reportId: "r" }), {
      accept: async () => {
        throw new Error("token exchange refused");
      },
      dispose: () => void disposed.push(true),
    });
    await expect(jobs.start("t:u1", task)).rejects.toThrow("token exchange refused");
    expect(await jobs.get("t:u1")).toBeUndefined();
    expect(disposed).toEqual([true]);
  });

  it("cancels a running job through its AbortSignal", async () => {
    const jobs = new JobManager();
    let seen: AbortSignal | undefined;
    const { state } = await jobs.start("t:u1", ({ signal }) => {
      seen = signal;
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
    });
    await tick();
    const cancelling = await jobs.cancel("t:u1");
    expect(cancelling?.jobId).toBe(state.jobId);
    expect(seen?.aborted).toBe(true);
    const done = await jobs.waitForChange("t:u1", state.jobId, 1000);
    expect(done).toMatchObject({ stage: "cancelled", error: { code: "cancelled" } });
  });

  it("reports a build complete when a cancel arrives after it started saving", async () => {
    const jobs = new JobManager();
    const saving = deferred();
    const save = deferred();
    const { state } = await jobs.start("t:u1", async ({ onProgress }) => {
      onProgress({ stage: "saving", percent: 92, message: "Saving your story" });
      saving.resolve();
      await save.promise; // the save is on its way and can't be called back
      return { reportId: "r1" };
    });
    await saving.promise;
    await jobs.cancel("t:u1", state.jobId);
    save.resolve();
    expect(await finished(jobs, "t:u1", state.jobId)).toMatchObject({ stage: "complete", reportId: "r1" });
  });

  it("cancels a queued job straight away without ever running it", async () => {
    const jobs = new JobManager({ maxConcurrent: 1 });
    const a = deferred();
    await jobs.start("t:u1", async () => (await a.promise, { reportId: "r1" }));
    let ran = false;
    const queued = (await jobs.start("t:u2", async () => ((ran = true), { reportId: "r2" }))).state;
    expect((await jobs.cancel("t:u2", queued.jobId))?.stage).toBe("cancelled");
    a.resolve();
    await tick();
    expect(ran).toBe(false);
  });

  it("maps failures to safe messages and keeps consent scopes", async () => {
    const jobs = new JobManager({ maxConcurrent: 2 });
    const failed = (await jobs.start("t:u1", async () => {
      throw new Error("secret internals: token=abc");
    })).state;
    const f = await jobs.waitForChange("t:u1", failed.jobId, 1000);
    expect(f?.stage).toBe("failed");
    expect(JSON.stringify(f)).not.toContain("token=abc");
    const consent = (await jobs.start("t:u2", async () => {
      throw new JobFailure("consent_required", "Need permission", ["https://graph.microsoft.com/User.Read"]);
    })).state;
    const c = await jobs.waitForChange("t:u2", consent.jobId, 1000);
    expect(c?.error).toMatchObject({ code: "consent_required", scopes: ["https://graph.microsoft.com/User.Read"] });
  });

  it("holds only fixed, content-free text when a build fails, whatever its error said", async () => {
    const store = new MemoryJobStore();
    const jobs = new JobManager({ store, maxConcurrent: 2 });
    const content = "Couldn't read chat 19:meeting_Zm9vYmFy@thread.v2 shared with carol@fabrikam.example";
    const failed = (await jobs.start("t:u1", async () => {
      throw new JobFailure("failed", content);
    })).state;
    const expired = (await jobs.start("t:u2", async () => {
      throw new JobFailure("sign_in_expired", content);
    })).state;
    const f = await finished(jobs, "t:u1", failed.jobId);
    const e = await finished(jobs, "t:u2", expired.jobId);
    expect(f).toMatchObject({ stage: "failed", message: FAILED_MESSAGE, error: { code: "failed", message: FAILED_MESSAGE } });
    expect(e).toMatchObject({ stage: "failed", error: { code: "sign_in_expired", message: "Your sign-in expired during the build. Start again." } });
    const rows = JSON.stringify([await store.get("t:u1"), await store.get("t:u2"), f, e]);
    expect(rows).not.toContain("carol@fabrikam.example");
    expect(rows).not.toContain("19:meeting");
  });

  it("holds only progress in job state: no settings, content or tokens", async () => {
    const jobs = new JobManager();
    const { state } = await jobs.start("t:u1", async ({ onProgress }) => {
      onProgress({ stage: "acquiring", percent: 10, message: "Reading Meetings (3 so far)", counts: { Meetings: 3 } });
      return { reportId: "r" };
    });
    const done = await jobs.waitForChange("t:u1", state.jobId, 1000);
    expect(Object.keys(done ?? {}).sort()).toEqual(["completedAt", "counts", "jobId", "message", "percent", "reportId", "stage", "startedAt", "updatedAt"]);
  });

  it("only lets a person see their own jobs", async () => {
    const jobs = new JobManager();
    const { state } = await jobs.start("t:u1", async () => ({ reportId: "r" }));
    expect(await jobs.get("t:u2", state.jobId)).toBeUndefined();
    expect(await jobs.cancel("t:u2", state.jobId)).toBeUndefined();
  });

  it("expires finished jobs after the TTL and forgets a user's jobs on request", async () => {
    let now = new Date("2026-12-06T12:00:00Z");
    const jobs = new JobManager({ ttlMs: 60_000, now: () => now });
    const s = (await jobs.start("t:u1", async () => ({ reportId: "r" }))).state;
    await jobs.waitForChange("t:u1", s.jobId, 1000);
    expect(await jobs.get("t:u1")).toBeDefined();
    now = new Date(now.getTime() + 61_000);
    expect(await jobs.get("t:u1")).toBeUndefined();
    const gate = deferred();
    let signal: AbortSignal | undefined;
    await jobs.start("t:u1", async (ctx) => ((signal = ctx.signal), await gate.promise, { reportId: "r" }));
    await tick();
    expect(await jobs.forget("t:u1")).toEqual({ forgotten: 1, stopped: 1, unconfirmed: 0 });
    expect(signal?.aborted).toBe(true);
    expect(await jobs.get("t:u1")).toBeUndefined();
    gate.resolve();
  });
});
