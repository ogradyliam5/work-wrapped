import { randomUUID } from "node:crypto";
import type { GenerationProgress, GenerationStage } from "@workwrapped/pipeline";
import { HEARTBEAT_MS, MemoryJobStore, STALE_MS, type JobStore, type WriteOutcome } from "./job-store";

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
  /**
   * Write progress now and wait for the store's answer. A stop asked for from another instance
   * (delete_my_data there) aborts `signal`, so call this right before saving and check `signal` after.
   */
  checkIn: () => Promise<void>;
}

/** One build: runs the pipeline and saves the story, returning its id. */
export interface JobTask {
  (ctx: JobRunContext): Promise<{ reportId: string }>;
  /**
   * Runs once when the build is accepted (it is not a duplicate), before it can wait in the queue:
   * the build's on-behalf-of exchange. If it throws, start() rejects and nothing is kept.
   */
  accept?: () => Promise<void>;
  /** Releases what `accept` took (the build's tokens). Called once, when the build ends or is not accepted. */
  dispose?: () => void;
}

/**
 * A failure the person is told about. Its message reaches job state only if it is one of the fixed
 * texts below; any other text (and any other error) becomes the fixed text for its code.
 */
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

// Job state holds only fixed, content-free text: these, and the pipeline's progress lines (stage, source
// labels and counts). Nothing Microsoft 365 or an error says is kept, as it can quote ids, names or addresses.
export const CANCELLED_MESSAGE = "The build was cancelled. Nothing was saved.";
export const FAILED_MESSAGE = "The build stopped because of an error. Nothing was saved; you can start again.";
export const INTERRUPTED_MESSAGE = "That build was interrupted. Start again.";
export const SIGN_IN_EXPIRED = "Your sign-in expired during the build. Start again.";
export const CONSENT_MESSAGE = "WorkWrapped needs your permission to read your profile, time zone or OneDrive folder.";
export const NO_ENTRA_MESSAGE = "Building stories here needs Microsoft Entra sign-in, which this server doesn't have.";
/** Shown, instead of Microsoft Graph's error text, while a source that couldn't be read is skipped. */
export const SOURCE_PROBLEM_MESSAGE = "Some of your data couldn't be read.";
const WAITING_MESSAGE = "Waiting for a free slot (other stories are being built)";

const FAILURE_MESSAGES: Record<JobFailureCode, string> = {
  consent_required: CONSENT_MESSAGE,
  sign_in_expired: SIGN_IN_EXPIRED,
  cancelled: CANCELLED_MESSAGE,
  interrupted: INTERRUPTED_MESSAGE,
  failed: FAILED_MESSAGE,
};
const FIXED_FAILURE_MESSAGES: ReadonlySet<string> = new Set([...Object.values(FAILURE_MESSAGES), NO_ENTRA_MESSAGE]);

interface Entry {
  userKey: string;
  state: JobState;
  controller: AbortController;
  waiters: Set<() => void>;
  expiresAt: number;
  /** Dropped when the build ends, with whatever it holds (the caller's identity and tokens). */
  task?: JobTask;
  /** Set while the job waits in this instance's queue. */
  queued: boolean;
  /** Forgotten (delete_my_data): nothing about it is written again. */
  forgotten?: boolean;
  heartbeat?: ReturnType<typeof setInterval>;
  lastWrite?: { at: number; stage: GenerationStage };
  /** The job's store writes, one after another in the order they were made (never rejects). */
  writes: Promise<void>;
  /** Settles when the build has finished running on this instance. */
  settled?: Promise<void>;
}

/** What forget() did. */
export interface ForgetResult {
  /** Jobs forgotten, here or in the store. */
  forgotten: number;
  /** Builds on this instance that were stopped (or had finished saving, before the deletion that follows). */
  stopped: number;
  /** Builds asked to stop that couldn't be seen to stop: on another instance, or still saving here. */
  unconfirmed: number;
}

export interface JobManagerOptions {
  /** Builds at once on this instance (WW_MAX_CONCURRENT_JOBS, default 1); more wait as "queued". */
  maxConcurrent?: number;
  /** Builds at once across every instance sharing the store (WW_MAX_CONCURRENT_JOBS_TOTAL). Unset: per instance only. */
  maxConcurrentTotal?: number;
  /** How long a finished job's state is kept (WW_JOB_TTL_MINUTES). */
  ttlMs?: number;
  now?: () => Date;
  /** Where job state is written through to: memory (default) or Azure Table storage (Organisation tier). */
  store?: JobStore;
  /** A build's instance writes progress at least this often (default 30 s). */
  heartbeatMs?: number;
  /** A job over the total limit re-checks this often (default 15 s). */
  recheckMs?: number;
  /** How often a progress check for a build on another instance re-reads the store (default 1 s). */
  pollMs?: number;
}

const ACTIVE: ReadonlySet<GenerationStage> = new Set(["queued", "connecting", "acquiring", "analysing", "saving"]);
/** Progress is written at most this often, except when the stage changes. */
const WRITE_EVERY_MS = 5_000;
/** forget() waits this long for a build that is already saving here (a save can't be called back). */
const SAVE_WAIT_MS = 20_000;

export const isActive = (s: Pick<JobState, "stage">) => ACTIVE.has(s.stage);

export class JobManager {
  private readonly byUser = new Map<string, Entry[]>();
  /** Per person, the start or forget in progress on this instance: the next one waits for it. */
  private readonly starting = new Map<string, Promise<void>>();
  private readonly queue: Entry[] = [];
  private running = 0;
  private recheck?: ReturnType<typeof setTimeout>;
  private readonly maxConcurrent: number;
  private readonly maxConcurrentTotal?: number;
  private readonly ttlMs: number;
  private readonly now: () => Date;
  private readonly store: JobStore;
  private readonly heartbeatMs: number;
  private readonly recheckMs: number;
  private readonly pollMs: number;

  constructor(opts: JobManagerOptions = {}) {
    this.maxConcurrent = Math.max(1, opts.maxConcurrent ?? 1);
    this.maxConcurrentTotal = opts.maxConcurrentTotal;
    this.ttlMs = opts.ttlMs ?? 30 * 60_000;
    this.now = opts.now ?? (() => new Date());
    this.store = opts.store ?? new MemoryJobStore(this.now);
    this.heartbeatMs = opts.heartbeatMs ?? HEARTBEAT_MS;
    this.recheckMs = opts.recheckMs ?? 15_000;
    this.pollMs = opts.pollMs ?? 1_000;
  }

  /**
   * Start a job, or return the person's job that is already active here or on another instance. A new
   * job is accepted (`task.accept`: its token exchange) before it can wait in the queue. Starts for one
   * person run one at a time on this instance, and the store's claim settles a race between instances.
   */
  start(userKey: string, task: JobTask): Promise<{ state: JobState; existing: boolean }> {
    return this.oneAtATime(userKey, () => this.startNow(userKey, task));
  }

  private async startNow(userKey: string, task: JobTask): Promise<{ state: JobState; existing: boolean }> {
    this.sweep();
    const local = this.entries(userKey).find((e) => isActive(e.state));
    if (local) return this.duplicate(task, this.snapshot(local));
    const remote = await this.remote(userKey);
    if (remote && isActive(remote)) return this.duplicate(task, remote);
    try {
      await task.accept?.();
    } catch (err) {
      task.dispose?.();
      throw err;
    }

    const ts = this.now().toISOString();
    const state: JobState = { jobId: `job_${randomUUID()}`, stage: "queued", percent: 0, message: "Waiting to start", counts: {}, startedAt: ts, updatedAt: ts };
    // Another instance may have started a build for this person since the check above: then that is their job.
    const holder = await this.store.claim(userKey, structuredClone(state)).catch((err: unknown) => (this.logStoreError(err), undefined));
    if (holder) return this.duplicate(task, holder);
    const entry: Entry = {
      userKey,
      state,
      controller: new AbortController(),
      waiters: new Set(),
      expiresAt: this.now().getTime() + this.ttlMs,
      task,
      queued: true,
      lastWrite: { at: this.now().getTime(), stage: state.stage },
      writes: Promise.resolve(),
    };
    this.byUser.set(userKey, [entry, ...this.entries(userKey)].slice(0, 3));
    // The instance that took the build keeps its row fresh, so other instances know it is alive.
    entry.heartbeat = setInterval(() => this.update(entry, {}, true), this.heartbeatMs);
    entry.heartbeat.unref?.();
    this.queue.push(entry);
    await this.pump();
    if (entry.queued && entry.state.message !== WAITING_MESSAGE) this.update(entry, { message: WAITING_MESSAGE }, true);
    return { state: this.snapshot(entry), existing: false };
  }

  /** The caller's job by id, or their most recent job; a build on another instance comes from the store. */
  async get(userKey: string, jobId?: string): Promise<JobState | undefined> {
    this.sweep();
    const entry = this.find(userKey, jobId);
    if (entry) return this.snapshot(entry);
    const remote = await this.remote(userKey);
    return remote && (!jobId || remote.jobId === jobId) ? remote : undefined;
  }

  /** Whether this instance runs the job (and so can cancel it). */
  runsHere(userKey: string, jobId?: string): boolean {
    return !!this.find(userKey, jobId);
  }

  /** Cancel the caller's job (by id, or their active one) on this instance. A queued job is cancelled at once. */
  async cancel(userKey: string, jobId?: string): Promise<JobState | undefined> {
    const list = this.entries(userKey);
    const entry = jobId ? list.find((e) => e.state.jobId === jobId) : list.find((e) => isActive(e.state));
    if (!entry) return this.get(userKey, jobId);
    if (isActive(entry.state)) {
      entry.controller.abort();
      if (entry.queued) {
        this.dequeue(entry);
        this.fail(entry, new JobFailure("cancelled", CANCELLED_MESSAGE));
        this.release(entry);
      }
    }
    return this.snapshot(entry);
  }

  /** Resolve when the job changes or `timeoutMs` passes (long-poll for progress). */
  async waitForChange(userKey: string, jobId: string, timeoutMs: number, signal?: AbortSignal): Promise<JobState | undefined> {
    const entry = this.find(userKey, jobId);
    if (!entry) return this.pollRemote(userKey, jobId, timeoutMs, signal);
    if (!isActive(entry.state)) return this.snapshot(entry);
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

  /**
   * Cancel and forget everything about a person's jobs (delete_my_data). A build on this instance stops
   * (one already saving is waited for, so the deletion that follows removes what it saved). A build on
   * another instance is asked to stop through its row, which is then deleted: that instance stops at its
   * next check-in and saves nothing, but this one can't see it happen, so it counts as unconfirmed.
   */
  forget(userKey: string): Promise<ForgetResult> {
    return this.oneAtATime(userKey, () => this.forgetNow(userKey));
  }

  private async forgetNow(userKey: string): Promise<ForgetResult> {
    const list = this.entries(userKey);
    this.byUser.delete(userKey);
    let stopped = 0;
    const saving: Promise<void>[] = [];
    for (const e of list) {
      e.forgotten = true;
      if (isActive(e.state)) {
        stopped++;
        if (e.state.stage === "saving" && e.settled) saving.push(e.settled);
        e.controller.abort();
        if (e.queued) {
          this.dequeue(e);
          this.release(e);
        }
      }
      clearInterval(e.heartbeat);
    }
    let unconfirmed = 0;
    if (saving.length && !(await settlesWithin(Promise.all(saving), SAVE_WAIT_MS))) {
      stopped -= saving.length;
      unconfirmed += saving.length;
    }
    await Promise.all(list.map((e) => e.writes));
    const remote = list.length ? undefined : await this.remote(userKey);
    if (remote && isActive(remote)) {
      await this.store.requestCancel(userKey, remote.jobId).catch((err: unknown) => this.logStoreError(err));
      unconfirmed++;
    }
    await this.store.delete(userKey).catch((err: unknown) => this.logStoreError(err));
    return { forgotten: list.length + (remote ? 1 : 0), stopped, unconfirmed };
  }

  /** Builds running on this instance now. */
  get activeCount(): number {
    return this.running;
  }

  // ---------------------------------------------------------------- running

  private async pump(): Promise<void> {
    while (this.queue.length && this.running < this.maxConcurrent) {
      if (this.maxConcurrentTotal !== undefined) {
        const busy = await this.store.activeCount().catch((err: unknown) => (this.logStoreError(err), 0));
        if (busy >= this.maxConcurrentTotal) {
          // Over the limit across instances: wait as queued and look again shortly.
          for (const e of this.queue) if (e.state.message !== WAITING_MESSAGE) this.update(e, { message: WAITING_MESSAGE }, true);
          clearTimeout(this.recheck);
          this.recheck = setTimeout(() => void this.pump(), this.recheckMs);
          this.recheck.unref?.();
          return;
        }
        if (!this.queue.length || this.running >= this.maxConcurrent) return;
      }
      const entry = this.queue.shift()!;
      entry.settled = this.run(entry);
    }
  }

  private async run(entry: Entry): Promise<void> {
    entry.queued = false;
    this.running++;
    try {
      const task = entry.task;
      if (entry.controller.signal.aborted || !task) throw new JobFailure("cancelled", CANCELLED_MESSAGE);
      // Running from now on, for the limit across instances too.
      this.update(entry, { stage: "connecting", message: "Starting" }, true);
      const { reportId } = await task({
        signal: entry.controller.signal,
        // A source's own error text stays out of job state: it becomes a fixed line.
        onProgress: (p) => this.update(entry, { stage: p.stage, percent: p.percent, message: p.problem ? SOURCE_PROBLEM_MESSAGE : p.message, ...(p.counts ? { counts: p.counts } : {}) }),
        checkIn: async () => {
          this.persist(entry, true);
          await entry.writes;
        },
      });
      // Saved: a cancel that arrived while saving came too late, and saying otherwise would be untrue.
      this.update(entry, { stage: "complete", percent: 100, message: "Your story is ready", reportId, completedAt: this.now().toISOString() }, true);
    } catch (err) {
      this.fail(entry, err);
    } finally {
      this.release(entry);
      this.running--;
      void this.pump();
    }
  }

  /** Run `fn` once any earlier call for the same person on this instance has settled. */
  private oneAtATime<T>(userKey: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.starting.get(userKey) ?? Promise.resolve();
    const result = previous.then(fn);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.starting.set(userKey, settled);
    void settled.then(() => {
      if (this.starting.get(userKey) === settled) this.starting.delete(userKey);
    });
    return result;
  }

  /** A start for a person who already has an active job: the new task is not kept (what it accepted is released). */
  private duplicate(task: JobTask, state: JobState): { state: JobState; existing: boolean } {
    task.dispose?.();
    return { state, existing: true };
  }

  /** The build has ended (or never ran): stop its heartbeat and let go of its task and tokens. */
  private release(entry: Entry) {
    clearInterval(entry.heartbeat);
    const task = entry.task;
    entry.task = undefined;
    task?.dispose?.();
  }

  private dequeue(entry: Entry) {
    const i = this.queue.indexOf(entry);
    if (i >= 0) this.queue.splice(i, 1);
    entry.queued = false;
  }

  private fail(entry: Entry, err: unknown) {
    const aborted = entry.controller.signal.aborted;
    const failure = err instanceof JobFailure ? err : aborted ? new JobFailure("cancelled", CANCELLED_MESSAGE) : new JobFailure("failed", FAILED_MESSAGE);
    // Internals stay in the server log only, by message; never in job state.
    if (!(err instanceof JobFailure) && !aborted) console.error("[jobs] build failed:", err instanceof Error ? err.message : err);
    if (err instanceof JobFailure && !FIXED_FAILURE_MESSAGES.has(err.message)) console.error(`[jobs] build failed (${err.code}) with a message that isn't kept`);
    const message = FIXED_FAILURE_MESSAGES.has(failure.message) ? failure.message : FAILURE_MESSAGES[failure.code];
    clearInterval(entry.heartbeat);
    this.update(
      entry,
      {
        stage: failure.code === "cancelled" ? "cancelled" : "failed",
        message,
        error: { code: failure.code, message, ...(failure.scopes ? { scopes: failure.scopes } : {}) },
        completedAt: this.now().toISOString(),
      },
      true,
    );
  }

  // ---------------------------------------------------------------- state

  private find(userKey: string, jobId?: string): Entry | undefined {
    const list = this.entries(userKey);
    return jobId ? list.find((e) => e.state.jobId === jobId) : list[0];
  }

  private entries(userKey: string): Entry[] {
    return this.byUser.get(userKey) ?? [];
  }

  private update(entry: Entry, patch: Partial<JobState>, force = false) {
    // Progress never goes backwards and never claims 100% before completion.
    const percent = patch.percent === undefined ? entry.state.percent : patch.stage === "complete" ? 100 : Math.min(99, Math.max(entry.state.percent, patch.percent));
    entry.state = { ...entry.state, ...patch, percent, updatedAt: this.now().toISOString() };
    entry.expiresAt = this.now().getTime() + this.ttlMs;
    for (const w of [...entry.waiters]) w();
    this.persist(entry, force);
  }

  /**
   * Write through to the store: at once on a new stage, otherwise at most every few seconds. Never fatal.
   * A job's writes go one at a time, in order, so a slow early write can't land after a later one.
   */
  private persist(entry: Entry, force: boolean) {
    if (entry.forgotten) return;
    const t = this.now().getTime();
    const last = entry.lastWrite;
    if (!force && last && last.stage === entry.state.stage && t - last.at < WRITE_EVERY_MS) return;
    entry.lastWrite = { at: t, stage: entry.state.stage };
    const state = structuredClone(entry.state);
    entry.writes = entry.writes
      .then(async () => {
        if (!entry.forgotten) this.heard(entry, await this.store.update(entry.userKey, state));
      })
      .catch((err: unknown) => this.logStoreError(err));
  }

  /** The store's answer to a progress write: carry on, stop (asked from another instance), or stop and forget (row deleted or replaced). */
  private heard(entry: Entry, outcome: WriteOutcome) {
    if (outcome === "written") return;
    if (outcome === "gone") {
      entry.forgotten = true;
      const list = this.entries(entry.userKey).filter((e) => e !== entry);
      if (list.length) this.byUser.set(entry.userKey, list);
      else this.byUser.delete(entry.userKey);
    }
    if (!isActive(entry.state)) return;
    entry.controller.abort();
    if (entry.queued) {
      this.dequeue(entry);
      this.fail(entry, new JobFailure("cancelled", CANCELLED_MESSAGE));
      this.release(entry);
    }
  }

  /**
   * The person's job as another instance last wrote it. A build that went quiet for two minutes lost its
   * instance (restart or scale-in): its token went with it, so it is reported as interrupted from the
   * moment it went quiet. That is worked out on each read, never written back: a write here could land
   * after a deletion or a newer build's row.
   */
  private async remote(userKey: string): Promise<JobState | undefined> {
    const stored = await this.store.get(userKey).catch((err: unknown) => (this.logStoreError(err), undefined));
    if (!stored) return undefined;
    let state = stored;
    if (isActive(stored) && this.now().getTime() - Date.parse(stored.updatedAt) >= STALE_MS) {
      const quiet = new Date(Date.parse(stored.updatedAt) + STALE_MS).toISOString();
      state = { ...stored, stage: "failed", message: INTERRUPTED_MESSAGE, error: { code: "interrupted", message: INTERRUPTED_MESSAGE }, completedAt: quiet, updatedAt: quiet };
    }
    if (!isActive(state) && this.now().getTime() - Date.parse(state.updatedAt) > this.ttlMs) return undefined;
    return state;
  }

  private async pollRemote(userKey: string, jobId: string, timeoutMs: number, signal?: AbortSignal): Promise<JobState | undefined> {
    const first = await this.get(userKey, jobId);
    if (!first || !isActive(first)) return first;
    const deadline = Date.now() + Math.max(0, timeoutMs);
    let current = first;
    while (Date.now() < deadline && !signal?.aborted) {
      await new Promise((r) => setTimeout(r, Math.min(this.pollMs, Math.max(0, deadline - Date.now()))));
      const next = await this.get(userKey, jobId);
      if (!next) return current;
      if (next.updatedAt !== current.updatedAt || next.stage !== current.stage) return next;
      current = next;
    }
    return current;
  }

  private logStoreError(err: unknown) {
    console.error("[jobs] job store:", err instanceof Error ? err.message : err);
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

/** Whether `promise` settles within `ms`. */
async function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), ms)));
  const settled = promise.then(
    () => true,
    () => true,
  );
  try {
    return await Promise.race([settled, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
