import { randomUUID } from "node:crypto";
import type { GenerationProgress, GenerationStage } from "@workwrapped/pipeline";

/**
 * Short-lived generation job state: the only thing the server keeps between requests about a
 * build. Stage, percentage, a progress message, per-source counts, the resulting report id and
 * error text. No settings, message content, names or tokens are stored here. Finished jobs
 * expire after `ttlMs`.
 *
 * Jobs are keyed by the caller's identity key (`tid:oid`, from the validated token). A caller can
 * only ever see or cancel their own jobs; there is no lookup by job id alone.
 */
export interface JobState {
  jobId: string;
  stage: GenerationStage;
  percent: number;
  message: string;
  counts: Record<string, number>;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  reportId?: string;
  error?: { code: JobFailureCode; message: string; scopes?: string[] };
}

export type JobFailureCode = "consent_required" | "sign_in_expired" | "cancelled" | "interrupted" | "failed";

export interface JobRunContext {
  signal: AbortSignal;
  onProgress: (p: GenerationProgress) => void;
}

/** One build: runs the pipeline and saves the story, returning its id. */
export type JobTask = (ctx: JobRunContext) => Promise<{ reportId: string }>;

/** A failure whose message is safe to show the person (everything else becomes a generic message). */
export class JobFailure extends Error {
  constructor(
    readonly code: JobFailureCode,
    message: string,
    readonly scopes?: string[],
  ) {
    super(message);
    this.name = "JobFailure";
  }
}

export const CANCELLED_MESSAGE = "The build was cancelled. Nothing was saved.";
export const FAILED_MESSAGE = "The build stopped because of an error. Nothing was saved; you can start again.";

interface Entry {
  state: JobState;
  controller: AbortController;
  waiters: Set<() => void>;
  expiresAt: number;
  /** Set while the job waits for a free slot; cancelling a queued job removes it. */
  queued?: () => void;
}

export interface JobManagerOptions {
  /** Builds at once on this instance (WW_MAX_CONCURRENT_JOBS, default 1); more wait as "queued". */
  maxConcurrent?: number;
  /** How long a finished job's state is kept (WW_JOB_TTL_MINUTES). */
  ttlMs?: number;
  now?: () => Date;
}

const ACTIVE: ReadonlySet<GenerationStage> = new Set(["queued", "connecting", "acquiring", "analysing", "saving"]);

export const isActive = (s: Pick<JobState, "stage">) => ACTIVE.has(s.stage);

export class JobManager {
  private readonly byUser = new Map<string, Entry[]>();
  private readonly queue: Entry[] = [];
  private running = 0;
  private readonly maxConcurrent: number;
  private readonly ttlMs: number;
  private readonly now: () => Date;

  constructor(opts: JobManagerOptions = {}) {
    this.maxConcurrent = Math.max(1, opts.maxConcurrent ?? 1);
    this.ttlMs = opts.ttlMs ?? 30 * 60_000;
    this.now = opts.now ?? (() => new Date());
  }

  /** Start a job, or return the person's job that is already active (one active job per person). */
  async start(userKey: string, task: JobTask): Promise<{ state: JobState; existing: boolean }> {
    this.sweep();
    const active = this.entries(userKey).find((e) => isActive(e.state));
    if (active) return { state: this.snapshot(active), existing: true };

    const ts = this.now().toISOString();
    const entry: Entry = {
      state: { jobId: `job_${randomUUID()}`, stage: "queued", percent: 0, message: "Waiting to start", counts: {}, startedAt: ts, updatedAt: ts },
      controller: new AbortController(),
      waiters: new Set(),
      expiresAt: this.now().getTime() + this.ttlMs,
    };
    this.byUser.set(userKey, [entry, ...this.entries(userKey)].slice(0, 3));

    const run = async () => {
      entry.queued = undefined;
      this.running++;
      try {
        if (entry.controller.signal.aborted) throw new JobFailure("cancelled", CANCELLED_MESSAGE);
        const { reportId } = await task({
          signal: entry.controller.signal,
          onProgress: (p) => this.update(entry, { stage: p.stage, percent: p.percent, message: p.message, ...(p.counts ? { counts: p.counts } : {}) }),
        });
        if (entry.controller.signal.aborted) throw new JobFailure("cancelled", CANCELLED_MESSAGE);
        this.update(entry, { stage: "complete", percent: 100, message: "Your story is ready", reportId, completedAt: this.now().toISOString() });
      } catch (err) {
        this.fail(entry, err);
      } finally {
        this.running--;
        this.next();
      }
    };

    if (this.running < this.maxConcurrent) void run();
    else {
      entry.queued = () => void run();
      this.queue.push(entry);
      this.update(entry, { message: "Waiting for a free slot (another story is being built)" });
    }
    return { state: this.snapshot(entry), existing: false };
  }

  /** The caller's job by id, or their most recent job. */
  async get(userKey: string, jobId?: string): Promise<JobState | undefined> {
    this.sweep();
    const entry = this.find(userKey, jobId);
    return entry ? this.snapshot(entry) : undefined;
  }

  /** Cancel the caller's job (by id, or their active one). A queued job is cancelled at once. */
  async cancel(userKey: string, jobId?: string): Promise<JobState | undefined> {
    const list = this.entries(userKey);
    const entry = jobId ? list.find((e) => e.state.jobId === jobId) : list.find((e) => isActive(e.state));
    if (!entry) return undefined;
    if (isActive(entry.state)) {
      entry.controller.abort();
      if (entry.queued) {
        this.queue.splice(this.queue.indexOf(entry), 1);
        entry.queued = undefined;
        this.fail(entry, new JobFailure("cancelled", CANCELLED_MESSAGE));
      }
    }
    return this.snapshot(entry);
  }

  /** Resolve when the job changes or `timeoutMs` passes (long-poll for progress). */
  async waitForChange(userKey: string, jobId: string, timeoutMs: number, signal?: AbortSignal): Promise<JobState | undefined> {
    const entry = this.find(userKey, jobId);
    if (!entry || !isActive(entry.state)) return entry ? this.snapshot(entry) : undefined;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        entry.waiters.delete(done);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, timeoutMs));
      entry.waiters.add(done);
      signal?.addEventListener("abort", done, { once: true });
    });
    return this.snapshot(entry);
  }

  /** Cancel and forget everything about a person's jobs (delete_my_data). Returns how many were forgotten. */
  async forget(userKey: string): Promise<number> {
    const list = this.entries(userKey);
    for (const e of list) {
      if (!isActive(e.state)) continue;
      e.controller.abort();
      if (e.queued) {
        this.queue.splice(this.queue.indexOf(e), 1);
        e.queued = undefined;
      }
    }
    this.byUser.delete(userKey);
    return list.length;
  }

  /** Builds running on this instance now. */
  get activeCount(): number {
    return this.running;
  }

  private next() {
    while (this.running < this.maxConcurrent && this.queue.length) this.queue.shift()?.queued?.();
  }

  private fail(entry: Entry, err: unknown) {
    const aborted = entry.controller.signal.aborted;
    const failure = err instanceof JobFailure ? err : aborted ? new JobFailure("cancelled", CANCELLED_MESSAGE) : new JobFailure("failed", FAILED_MESSAGE);
    // Internals stay in the server log only, by message; never in job state.
    if (!(err instanceof JobFailure) && !aborted) console.error("[jobs] build failed:", err instanceof Error ? err.message : err);
    this.update(entry, {
      stage: failure.code === "cancelled" ? "cancelled" : "failed",
      message: failure.message,
      error: { code: failure.code, message: failure.message, ...(failure.scopes ? { scopes: failure.scopes } : {}) },
      completedAt: this.now().toISOString(),
    });
  }

  private find(userKey: string, jobId?: string): Entry | undefined {
    const list = this.entries(userKey);
    return jobId ? list.find((e) => e.state.jobId === jobId) : list[0];
  }

  private entries(userKey: string): Entry[] {
    return this.byUser.get(userKey) ?? [];
  }

  private update(entry: Entry, patch: Partial<JobState>) {
    // Progress never goes backwards and never claims 100% before completion.
    const percent = patch.percent === undefined ? entry.state.percent : patch.stage === "complete" ? 100 : Math.min(99, Math.max(entry.state.percent, patch.percent));
    entry.state = { ...entry.state, ...patch, percent, updatedAt: this.now().toISOString() };
    entry.expiresAt = this.now().getTime() + this.ttlMs;
    for (const w of [...entry.waiters]) w();
  }

  private snapshot(entry: Entry): JobState {
    return structuredClone(entry.state);
  }

  private sweep() {
    const t = this.now().getTime();
    for (const [key, list] of this.byUser) {
      const kept = list.filter((e) => isActive(e.state) || e.expiresAt > t);
      if (kept.length) this.byUser.set(key, kept);
      else this.byUser.delete(key);
    }
  }
}
