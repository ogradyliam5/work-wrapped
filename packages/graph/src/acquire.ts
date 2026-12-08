import {
  appendAll,
  type Dataset,
  type NormalisedRecord,
  type ReportingPeriod,
  type SourceCheckpoint,
  type SourceCoverage,
  type SourceType,
  type User,
  type UserPreferences,
  zonedEndExclusive,
  zonedStartOfDay,
} from "@workwrapped/schema";
import { GraphClient, GraphError, TokenAcquisitionError } from "./client";
import { scopesForSource } from "./scopes";
import type { SourceContext, SourceOutcome } from "./sources/context";
import { fetchCalendar } from "./sources/calendar";
import { fetchFiles } from "./sources/files";
import { fetchReceivedMail, fetchSentMail } from "./sources/mail";
import { fetchPlannerTasks, fetchTodoTasks } from "./sources/tasks";
import { fetchChannelMessages, fetchChats } from "./sources/teams";
import { DEFAULT_LIMITS, type AcquisitionLimits, type AcquisitionProgress, type FetchLike, type SelectedChannel, type TokenProvider } from "./types";
import { resolveUser } from "./user";
import { dedupeById, isAbortError, mapLimit, maxIso, minIso, type Sleep } from "./util";

export const SOURCE_ORDER: readonly SourceType[] = ["mail-sent", "mail-received", "calendar", "teams-chat", "teams-channel", "files", "planner", "todo", "transcript"];

/** Sources whose late earliest record suggests deleted / retention-expired data. */
const RETENTION_SOURCES = new Set<SourceType>(["mail-sent", "mail-received", "calendar", "teams-chat", "teams-channel"]);

const RUNNERS: Partial<Record<SourceType, (ctx: SourceContext) => Promise<SourceOutcome>>> = {
  "mail-sent": fetchSentMail,
  "mail-received": fetchReceivedMail,
  calendar: fetchCalendar,
  "teams-chat": fetchChats,
  "teams-channel": fetchChannelMessages,
  files: fetchFiles,
  planner: fetchPlannerTasks,
  todo: fetchTodoTasks,
};

export interface AcquireOptions {
  tokenProvider: TokenProvider;
  /** Signed-in user; resolved via resolveUser() when omitted. */
  user?: User;
  period: ReportingPeriod;
  preferences: UserPreferences;
  signal?: AbortSignal;
  onProgress?: (p: AcquisitionProgress) => void;
  /** Checkpoints from an earlier (aborted / failed) run. Sources marked done are skipped. */
  checkpoints?: SourceCheckpoint[];
  fetchImpl?: FetchLike;
  limits?: Partial<AcquisitionLimits>;
  /** Use Graph beta. Off by default: every source uses v1.0. */
  useBeta?: boolean;
  /** Teams channels the user explicitly selected (required for the teams-channel source). */
  channels?: SelectedChannel[];
  /** Records already acquired by the earlier run whose checkpoints are supplied (merged + de-duplicated). */
  resumeFrom?: Dataset;
  now?: () => Date;
  /** Test hook: replaces the abortable setTimeout used for Retry-After / backoff waits. */
  sleep?: Sleep;
}

export interface AcquireResult {
  dataset: Dataset;
  checkpoints: SourceCheckpoint[];
}

/** Thrown when the AbortSignal fires. `partial` can be fed back as { checkpoints, resumeFrom } to resume. */
export class AcquisitionAbortedError extends Error {
  constructor(readonly partial: AcquireResult) {
    super("Acquisition was cancelled");
    this.name = "AbortError";
  }
}

function recordSource(r: NormalisedRecord): SourceType {
  switch (r.kind) {
    case "mail":
      return r.direction === "sent" ? "mail-sent" : "mail-received";
    case "meeting":
      return "calendar";
    case "chat":
      return "teams-chat";
    case "channel":
      return "teams-channel";
    case "file":
      return "files";
    case "task":
      return r.source;
  }
}

function recordTime(r: NormalisedRecord): string {
  switch (r.kind) {
    case "meeting":
      return r.start;
    case "file":
      return r.modifiedAt;
    case "task":
      return r.createdAt;
    default:
      return r.sentAt;
  }
}

function datasetRecords(d: Dataset | undefined): NormalisedRecord[] {
  if (!d) return [];
  return [...d.mail, ...d.meetings, ...d.chats, ...d.channelMessages, ...d.files, ...d.tasks];
}

function freshCheckpoint(source: SourceType): SourceCheckpoint {
  return { source, done: false, pages: 0 };
}

/**
 * Acquire the signed-in user's own Microsoft 365 activity for the period, as normalised records.
 * Delegated + metadata-first; per-source failures never fail the run (they become coverage entries).
 */
export async function acquireDataset(opts: AcquireOptions): Promise<AcquireResult> {
  const limits: AcquisitionLimits = { ...DEFAULT_LIMITS, ...opts.limits };
  const client = new GraphClient({
    tokenProvider: opts.tokenProvider,
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.sleep ? { sleep: opts.sleep } : {}),
    useBeta: !!opts.useBeta,
    maxRetries: limits.maxRetries,
  });
  const now = opts.now ?? (() => new Date());
  const deadline = now().getTime() + limits.maxDurationMs;
  const timeUp = () => now().getTime() >= deadline;
  const user = opts.user ?? (await resolveUser(opts.tokenProvider, { client }));
  const period = opts.period;
  const start = zonedStartOfDay(period.start, period.timeZone);
  const end = zonedEndExclusive(period.end, period.timeZone);
  const prefs = opts.preferences;
  const snippets = prefs.contentAccess === "metadata-and-snippets";
  const channels = opts.channels ?? [];

  const checkpoints = new Map<SourceType, SourceCheckpoint>();
  for (const s of SOURCE_ORDER) {
    const prior = opts.checkpoints?.find((c) => c.source === s);
    checkpoints.set(s, prior ? { ...prior } : freshCheckpoint(s));
  }
  const prior = datasetRecords(opts.resumeFrom);
  const sinks = new Map<SourceType, NormalisedRecord[]>(SOURCE_ORDER.map((s) => [s, []]));
  const coverage = new Map<SourceType, SourceCoverage>();

  const requested = SOURCE_ORDER.filter((s) => prefs.sources?.[s]);
  let finished = 0;
  const expected = new Map<SourceType, number>();
  const progress = (p: Omit<AcquisitionProgress, "percent" | "expected">) => {
    const total = p.source ? expected.get(p.source) : undefined;
    opts.onProgress?.({ ...p, ...(total !== undefined ? { expected: total } : {}), percent: requested.length ? Math.round((finished / requested.length) * 100) : 100 });
  };

  const cover = (source: SourceType, patch: Partial<SourceCoverage> & Pick<SourceCoverage, "status">): SourceCoverage => {
    const records = sinks.get(source) ?? [];
    let earliest: string | undefined;
    let latest: string | undefined;
    for (const r of records) {
      const t = recordTime(r);
      earliest = minIso(earliest, t);
      latest = maxIso(latest, t);
    }
    const c: SourceCoverage = {
      source,
      recordsRetrieved: records.length,
      retentionGapDetected: false,
      permissions: scopesForSource(source, prefs),
      exhaustive: true,
      notes: [],
      ...patch,
    };
    if (earliest) c.earliestRecord = new Date(earliest).toISOString();
    if (latest) c.latestRecord = new Date(latest).toISOString();
    return c;
  };

  const runSource = async (source: SourceType): Promise<void> => {
    const checkpoint = checkpoints.get(source) as SourceCheckpoint;
    const notes: string[] = [];
    const sink = sinks.get(source) as NormalisedRecord[];
    if (!prefs.sources?.[source]) {
      coverage.set(source, cover(source, { status: "not-requested", permissions: [] }));
      return;
    }
    const runner = RUNNERS[source];
    if (!runner) {
      coverage.set(source, cover(source, { status: "unavailable", notes: ["Meeting transcripts are not acquired by this version (delegated transcript APIs are per-meeting and not enumerable)."] }));
      finished++;
      progress({ source, phase: "skipped", recordsRetrieved: 0, pages: 0, message: "not supported" });
      return;
    }
    if (source === "teams-channel" && channels.length === 0) {
      coverage.set(source, cover(source, { status: "not-requested", notes: ["No Teams channels were selected; channel messages are only read for channels you choose."] }));
      finished++;
      progress({ source, phase: "skipped", recordsRetrieved: 0, pages: 0, message: "no channels selected" });
      return;
    }
    // Carry over records from the run being resumed.
    if (checkpoint.done || checkpoint.cursor) {
      appendAll(sink, prior.filter((r) => recordSource(r) === source));
      if (!opts.resumeFrom && (checkpoint.done || checkpoint.pages > 0)) notes.push("Resumed from a checkpoint without the earlier records; counts may be incomplete.");
    }
    if (checkpoint.done) {
      coverage.set(source, cover(source, { status: notes.length ? "partial" : "complete", notes: ["Restored from checkpoint.", ...notes], exhaustive: source !== "files" }));
      finished++;
      progress({ source, phase: "completed", recordsRetrieved: sink.length, pages: checkpoint.pages, message: "restored from checkpoint" });
      return;
    }
    progress({ source, phase: "started", recordsRetrieved: sink.length, pages: checkpoint.pages });
    const scopes = scopesForSource(source, prefs);
    const ctx: SourceContext = {
      source,
      client,
      user,
      period,
      start,
      end,
      preferences: prefs,
      limits,
      scopes,
      snippets,
      channels,
      checkpoint,
      emit: (records, message) => {
        appendAll(sink, records);
        checkpoint.pages += 1;
        progress({ source, phase: "page", recordsRetrieved: sink.length, pages: checkpoint.pages, ...(message ? { message } : {}) });
      },
      note: (m) => notes.push(m),
      timeUp,
      expect: (total) => {
        expected.set(source, total);
        progress({ source, phase: "page", recordsRetrieved: sink.length, pages: checkpoint.pages });
      },
    };
    try {
      const outcome = await runner(ctx);
      checkpoint.done = true;
      checkpoint.cursor = undefined;
      checkpoint.completedThrough = end.toISOString();
      const deduped = dedupeById(sink);
      sink.length = 0;
      appendAll(sink, deduped);
      // Files come from search, which is never exhaustive: hitting its result cap is noted rather than
      // marking it partial. Every other source is enumerated, so a cap there means records were skipped.
      const searchBased = source === "files";
      const cappedEnumeration = outcome.truncated && !searchBased;
      const c = cover(source, { status: cappedEnumeration || outcome.partial || notes.some((n) => n.startsWith("Resumed")) ? "partial" : "complete", exhaustive: outcome.exhaustive, notes });
      if (RETENTION_SOURCES.has(source) && !outcome.truncated && c.earliestRecord) {
        const gapDays = (Date.parse(c.earliestRecord) - start.getTime()) / 86_400_000;
        if (gapDays > limits.retentionGapDays) {
          c.retentionGapDetected = true;
          c.notes.push(`Earliest retained item is ${c.earliestRecord.slice(0, 10)}, ${Math.round(gapDays)} days after the period start: older items may have been deleted or removed by a retention policy.`);
        }
      }
      coverage.set(source, c);
      finished++;
      progress({ source, phase: "completed", recordsRetrieved: c.recordsRetrieved, pages: checkpoint.pages });
    } catch (e) {
      if (isAbortError(e)) throw e;
      const { status, note } = classifyFailure(e, scopes);
      coverage.set(source, cover(source, { status, notes: [...notes, note] }));
      finished++;
      progress({ source, phase: status === "denied" ? "denied" : "failed", recordsRetrieved: sink.length, pages: checkpoint.pages, message: note });
    }
  };

  const build = (): AcquireResult => {
    for (const s of SOURCE_ORDER) if (!coverage.has(s)) coverage.set(s, cover(s, { status: "partial", notes: ["Cancelled before this source finished."] }));
    const all = SOURCE_ORDER.flatMap((s) => sinks.get(s) ?? []);
    const byKind = <K extends NormalisedRecord["kind"]>(k: K) => dedupeById(all.filter((r): r is Extract<NormalisedRecord, { kind: K }> => r.kind === k));
    const dataset: Dataset = {
      user,
      period,
      acquiredAt: now().toISOString(),
      coverage: SOURCE_ORDER.map((s) => coverage.get(s) as SourceCoverage),
      mail: byKind("mail"),
      meetings: byKind("meeting"),
      chats: byKind("chat"),
      channelMessages: byKind("channel"),
      files: byKind("file"),
      tasks: byKind("task"),
    };
    return { dataset, checkpoints: SOURCE_ORDER.map((s) => ({ ...(checkpoints.get(s) as SourceCheckpoint) })) };
  };

  const errors: unknown[] = [];
  await mapLimit(SOURCE_ORDER, limits.concurrency, (s) => runSource(s).catch((e: unknown) => void errors.push(e)));
  if (opts.signal?.aborted || errors.some(isAbortError)) throw new AcquisitionAbortedError(build());
  if (errors.length) throw errors[0];
  progress({ phase: "completed", recordsRetrieved: [...sinks.values()].reduce((n, s) => n + s.length, 0), pages: 0, message: "acquisition complete" });
  return build();
}

function classifyFailure(e: unknown, scopes: string[]): { status: SourceCoverage["status"]; note: string } {
  if (e instanceof TokenAcquisitionError) return { status: "denied", note: `Permission not granted (${scopes.join(", ")}): ${e.message}` };
  if (e instanceof GraphError) {
    if (e.isPermissionError || e.status === 401) return { status: "denied", note: `Access denied by Microsoft Graph (HTTP ${e.status} ${e.code}). Requires ${scopes.join(", ")}.` };
    if (e.status === 404 || e.code === "MailboxNotEnabledForRESTAPI" || e.code === "ResourceNotFound") return { status: "unavailable", note: `Not available for this account (HTTP ${e.status} ${e.code}).` };
    return { status: "error", note: `Microsoft Graph error HTTP ${e.status} ${e.code}: ${e.message}` };
  }
  return { status: "error", note: e instanceof Error ? e.message : String(e) };
}
