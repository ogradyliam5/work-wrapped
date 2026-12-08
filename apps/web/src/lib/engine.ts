import type { PeriodChoice } from "@workwrapped/pipeline/period";
import type { SourceType, UserPreferences, WrappedReport } from "@workwrapped/schema";
import { saveReport } from "./store";

// The pipeline (and, inside it, the demo generator or the Graph client) is imported on demand,
// so the landing page and the player never download analytics.

export type DataSource = "demo" | "graph";

export interface Progress {
  stage: "acquiring" | "analysing" | "saving" | "complete";
  percent: number;
  message: string;
  sources?: Record<string, number>;
}

export interface GenerateRequest {
  source: DataSource;
  period: PeriodChoice;
  preferences: UserPreferences;
  syncToOneDrive?: boolean;
  signal?: AbortSignal;
  onProgress: (p: Progress) => void;
}

/**
 * The whole pipeline runs in the employee's browser under their own delegated identity:
 * Graph acquisition -> deterministic analytics -> story planning -> private storage.
 * No server ever sees their content.
 */
export async function generateReport(req: GenerateRequest): Promise<WrappedReport> {
  const { onProgress, signal } = req;
  onProgress({ stage: "acquiring", percent: 2, message: req.source === "demo" ? "Building a sample year for a fictional colleague" : "Connecting to Microsoft 365" });
  const [{ runPipeline }, auth] = await Promise.all([import("@workwrapped/pipeline"), req.source === "graph" ? import("./auth") : Promise.resolve(undefined)]);
  const sources = (Object.entries(req.preferences.sources) as Array<[SourceType, boolean]>).filter(([, on]) => on).map(([s]) => s);
  const report = await runPipeline({
    settings: { period: req.period, contentAccess: req.preferences.contentAccess, sources },
    preferences: req.preferences,
    ...(auth ? { tokenProvider: auth.browserTokenProvider } : { demo: true }),
    ...(signal ? { signal } : {}),
    onProgress: (p) => {
      if (p.stage !== "connecting" && p.stage !== "acquiring" && p.stage !== "analysing") return;
      onProgress({ stage: p.stage === "connecting" ? "acquiring" : p.stage, percent: p.percent, message: p.message, ...(p.counts ? { sources: p.counts } : {}) });
    },
  });
  signal?.throwIfAborted();

  onProgress({ stage: "saving", percent: 92, message: "Saving privately" });
  await saveReport(report, req.source);
  if (req.syncToOneDrive && auth) {
    try {
      const { OneDriveLedgerStore } = await import("@workwrapped/graph");
      await new OneDriveLedgerStore({ tokenProvider: auth.browserTokenProvider }).save(report);
    } catch {
      /* local copy is still saved */
    }
  }
  onProgress({ stage: "complete", percent: 100, message: "Your Wrapped is ready" });
  return report;
}
