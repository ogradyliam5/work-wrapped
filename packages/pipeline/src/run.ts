import { analyse } from "@workwrapped/analytics";
import type { FetchLike, TokenProvider } from "@workwrapped/graph";
import type { Dataset, SourceType, UserPreferences, WrappedReport } from "@workwrapped/schema";
import { toReportingPeriod, type PeriodChoice } from "./period";

/** What the user chose before generation starts. */
export interface GenerationSettings {
  /** The period to cover: a calendar year, the last N months, or any dates the person picks. */
  period: PeriodChoice;
  /** "metadata-only" never reads bodies or previews; "metadata-and-snippets" reads short previews only. */
  contentAccess: UserPreferences["contentAccess"];
  /** Sources the user turned on for this run. */
  sources: SourceType[];
}

export type GenerationStage = "queued" | "connecting" | "acquiring" | "analysing" | "saving" | "complete" | "failed" | "cancelled";

export interface GenerationProgress {
  stage: GenerationStage;
  percent: number;
  message: string;
  /** Records counted so far per source label (numbers only, never content). */
  counts?: Record<string, number>;
  /**
   * A source couldn't be read, or Microsoft 365 refused it. `message` then carries Microsoft Graph's
   * own error text, which can quote ids, names or addresses: fine to show on the person's device, never to keep.
   */
  problem?: boolean;
}

export interface PipelineOptions {
  settings: GenerationSettings;
  preferences: UserPreferences;
  /** Delegated Graph tokens for the signed-in user (on-behalf-of). Omit only for demo runs. */
  tokenProvider?: TokenProvider;
  /** Synthetic data instead of Graph (dev/test only). */
  demo?: boolean;
  signal?: AbortSignal;
  onProgress: (p: GenerationProgress) => void;
  now?: () => Date;
  fetchImpl?: FetchLike;
  /** Where the story is built ("server" for the Copilot add-on); absent means the person's device. */
  builtOn?: WrappedReport["builtOn"];
}

const SOURCE_LABELS: Record<string, string> = {
  "mail-sent": "Emails sent",
  "mail-received": "Emails received",
  calendar: "Meetings",
  "teams-chat": "Chat messages",
  "teams-channel": "Channel posts",
  files: "Files",
  planner: "Planner tasks",
  todo: "To Do tasks",
};

/** "Reading Emails sent (12,000 of about 150,000)", or "(12,000 so far)" when the total isn't known. */
export function progressMessage(label: string, retrieved: number, expected?: number): string {
  const n = (v: number) => v.toLocaleString("en-GB");
  return expected !== undefined ? `Reading ${label} (${n(retrieved)} of about ${n(expected)})` : `Reading ${label} (${n(retrieved)} so far)`;
}

export function countBySource(d: Dataset): Record<string, number> {
  return {
    "Emails sent": d.mail.filter((m) => m.direction === "sent").length,
    "Emails received": d.mail.filter((m) => m.direction === "received").length,
    Meetings: d.meetings.length,
    "Chat messages": d.chats.length,
    "Channel posts": d.channelMessages.length,
    Files: d.files.length,
    Tasks: d.tasks.length,
  };
}

/**
 * Build a report for one user, entirely in memory:
 * Graph acquisition (delegated, metadata-first) -> deterministic analytics + story plan.
 * The raw dataset is dropped when this function returns; only the structured ledger is kept,
 * and the caller saves it to the user's own OneDrive.
 */
/** True when the chosen period shares at least a week with the sample year. */
function overlapsByAWeek(choice: { start: string; end: string }, sample: { start: string; end: string }): boolean {
  const start = choice.start > sample.start ? choice.start : sample.start;
  const end = choice.end < sample.end ? choice.end : sample.end;
  return Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`) >= 6 * 86_400_000;
}

export async function runPipeline(opts: PipelineOptions): Promise<WrappedReport> {
  const { settings, signal, onProgress } = opts;
  const now = opts.now ?? (() => new Date());
  const preferences: UserPreferences = {
    ...opts.preferences,
    contentAccess: settings.contentAccess,
    sources: Object.fromEntries(Object.keys(opts.preferences.sources).map((s) => [s, settings.sources.includes(s as SourceType)])) as UserPreferences["sources"],
  };

  let dataset: Dataset;
  if (opts.demo) {
    onProgress({ stage: "acquiring", percent: 10, message: "Building a synthetic sample period" });
    // Honour the chosen sources even for synthetic data: unselected sources are dropped.
    // Loaded on demand, so a browser run of the sample year never downloads the Graph client and vice versa.
    const { generateDemoDataset } = await import("@workwrapped/demo-data");
    const all = generateDemoDataset({ contentAccess: preferences.contentAccess });
    const on = (s: SourceType) => settings.sources.includes(s);
    dataset = {
      ...all,
      // The sample year honours a chosen period that falls inside it, so custom periods can be tried
      // without real data; any other period plays the whole sample year rather than an empty story.
      period: overlapsByAWeek(settings.period, all.period) ? toReportingPeriod(settings.period, all.period.timeZone) : all.period,
      mail:all.mail.filter((m) => on(m.direction === "sent" ? "mail-sent" : "mail-received")),
      meetings: on("calendar") ? all.meetings : [],
      chats: on("teams-chat") ? all.chats : [],
      channelMessages: on("teams-channel") ? all.channelMessages : [],
      files: on("files") ? all.files : [],
      tasks: all.tasks.filter((t) => on(t.source === "todo" ? "todo" : "planner")),
      coverage: all.coverage.filter((c) => on(c.source)),
    };
  } else {
    if (!opts.tokenProvider) throw new Error("A delegated token provider is required.");
    onProgress({ stage: "connecting", percent: 3, message: "Connecting to Microsoft 365 as you" });
    const { acquireDataset, resolveUser } = await import("@workwrapped/graph");
    const user = await resolveUser(opts.tokenProvider, { fetchImpl: opts.fetchImpl, signal });
    signal?.throwIfAborted();
    const period = toReportingPeriod(settings.period, user.timeZone);
    const counts: Record<string, number> = {};
    const result = await acquireDataset({
      tokenProvider: opts.tokenProvider,
      user,
      period,
      preferences,
      signal,
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
      now,
      onProgress: (p) => {
        if (p.source) counts[SOURCE_LABELS[p.source] ?? p.source] = p.recordsRetrieved;
        onProgress({
          stage: "acquiring",
          percent: Math.round(Math.min(70, 5 + p.percent * 0.65)),
          message: p.message ?? progressMessage(SOURCE_LABELS[p.source ?? ""] ?? "Microsoft 365", p.recordsRetrieved, p.expected),
          counts: { ...counts },
          ...(p.phase === "failed" || p.phase === "denied" ? { problem: true } : {}),
        });
      },
    });
    dataset = result.dataset;
  }
  signal?.throwIfAborted();
  onProgress({ stage: "analysing", percent: 75, message: "Finding projects, milestones and collaborators", counts: countBySource(dataset) });
  // Yield so progress is observable before the CPU-bound step.
  await new Promise((r) => setTimeout(r, 0));
  const report = analyse(dataset, { preferences, mode: "analytics", now: now().toISOString(), ...(opts.builtOn ? { builtOn: opts.builtOn } : {}) });
  signal?.throwIfAborted();
  return report;
}
