import { analyse } from "@workwrapped/analytics";
import { planSlides } from "@workwrapped/story";
import type { Dataset, ProcessingMode, ReportingPeriod, UserPreferences, WrappedReport } from "@workwrapped/schema";
import { config } from "./config";
import { saveReport } from "./store";

// Source- and mode-specific code (the demo generator, Graph acquisition and sign-in, Copilot
// enrichment) is imported on demand, so a demo run never downloads the Graph client and vice versa.
// Re-planning (./replan) and premium research (./research) live apart so the player and the
// report hub don't pull in analytics.

export type DataSource = "demo" | "graph";

export interface Progress {
  stage: "acquiring" | "analysing" | "enriching" | "saving" | "complete";
  percent: number;
  message: string;
  sources?: Record<string, number>;
}

export interface GenerateRequest {
  source: DataSource;
  mode: Extract<ProcessingMode, "analytics" | "standard">;
  period: ReportingPeriod;
  preferences: UserPreferences;
  syncToOneDrive?: boolean;
  signal?: AbortSignal;
  onProgress: (p: Progress) => void;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * The whole pipeline runs in the employee's browser under their own delegated identity:
 * Graph acquisition -> deterministic analytics -> (optional) licence-included Copilot
 * enrichment -> story planning -> private storage. No server ever sees their content.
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
  let report = analyse(dataset, { preferences: req.preferences, mode: "analytics" });
  // Raw records are discarded here: only the structured ledger is kept.
  signal?.throwIfAborted();

  if (req.mode === "standard" && req.source === "graph" && config.copilotApis) {
    onProgress({ stage: "enriching", percent: 75, message: "Asking Microsoft 365 Copilot to sharpen your highlights" });
    try {
      const [{ applyPatch, CopilotChatApiProvider }, { browserTokenProvider }] = await Promise.all([import("@workwrapped/providers"), import("./auth")]);
      const provider = new CopilotChatApiProvider({ tokenProvider: browserTokenProvider });
      const patch = await provider.enrich(report, { signal, budgetGbp: 0 });
      report = applyPatch(report, patch, { replan: (r) => planSlides(r) });
      report = { ...report, mode: "standard" };
    } catch (err) {
      onProgress({ stage: "enriching", percent: 80, message: `Copilot enrichment skipped: ${(err as Error).message}. Your analytics Wrapped is complete.` });
    }
  }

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
