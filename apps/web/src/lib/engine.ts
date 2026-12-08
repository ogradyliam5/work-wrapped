import { analyse } from "@workwrapped/analytics";
import { planSlides } from "@workwrapped/story";
import type { Dataset, ProcessingMode, ReportingPeriod, UserPreferences, WrappedReport } from "@workwrapped/schema";
import { config } from "./config";
import { saveReport } from "./store";

// Source-specific code (the demo generator, Graph acquisition and sign-in) is imported on demand,
// so a demo run never downloads the Graph client and vice versa. Re-planning (./replan) lives apart
// so the player and the report hub don't pull in analytics.

export type DataSource = "demo" | "graph";

export interface Progress {
  stage: "acquiring" | "analysing" | "saving" | "complete";
  percent: number;
  message: string;
  sources?: Record<string, number>;
}

export interface GenerateRequest {
  source: DataSource;
  period: ReportingPeriod;
  preferences: UserPreferences;
  syncToOneDrive?: boolean;
  signal?: AbortSignal;
  onProgress: (p: Progress) => void;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * The whole pipeline runs in the employee's browser under their own delegated identity:
 * Graph acquisition -> deterministic analytics -> story planning -> private storage. No server ever sees their content.
 */
export async function generateReport(req: GenerateRequest): Promise<WrappedReport> {
  const { onProgress, signal } = req;
  let dataset: Dataset;
  onProgress({ stage: "acquiring", percent: 2, message: req.source === "demo" ? "Building a sample year for a fictional colleague" : "Connecting to Microsoft 365" });
  await tick();
  if (req.source === "demo") {
    const { generateDemoDataset } = await import("@workwrapped/demo-data");
    dataset = generateDemoDataset({ contentAccess: req.preferences.contentAccess });
    onProgress({ stage: "acquiring", percent: 35, message: "Sample year ready", sources: countBySource(dataset) });
  } else {
    const [{ acquireDataset, resolveUser }, { browserTokenProvider }] = await Promise.all([import("@workwrapped/graph"), import("./auth")]);
    const user = await resolveUser(browserTokenProvider);
    const result = await acquireDataset({
      tokenProvider: browserTokenProvider,
      user,
      period: req.period,
      preferences: req.preferences,
      signal,
      onProgress: (p) =>
        onProgress({
          stage: "acquiring",
          percent: Math.min(60, 5 + p.percent * 0.55),
          message: p.message ?? `Reading ${p.source ?? "Microsoft 365"} (${p.recordsRetrieved.toLocaleString()} so far)`,
        }),
    });
    dataset = result.dataset;
    onProgress({ stage: "acquiring", percent: 60, message: "Your year is in", sources: countBySource(dataset) });
  }
  signal?.throwIfAborted();

  onProgress({ stage: "analysing", percent: 65, message: "Finding projects, milestones and collaborators" });
  await tick();
  const report = analyse(dataset, { preferences: req.preferences, mode: "analytics" });
  // Raw records are discarded here: only the structured ledger is kept.
  signal?.throwIfAborted();

  onProgress({ stage: "saving", percent: 92, message: "Saving privately" });
  await saveReport(report, req.source);
  if (req.syncToOneDrive && req.source === "graph") {
    try {
      const [{ OneDriveLedgerStore }, { browserTokenProvider }] = await Promise.all([import("@workwrapped/graph"), import("./auth")]);
      await new OneDriveLedgerStore({ tokenProvider: browserTokenProvider }).save(report);
    } catch {
      /* local copy is still saved */
    }
  }
  onProgress({ stage: "complete", percent: 100, message: "Your Wrapped is ready" });
  return report;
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
