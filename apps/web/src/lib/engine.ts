import type { GenerationProgress, PeriodChoice } from "@workwrapped/pipeline";
import type { SourceType, UserPreferences, WrappedReport } from "@workwrapped/schema";
import { saveReport } from "./store";

// The pipeline (and, inside it, the demo generator or the Graph client) is imported on demand,
// so the landing page and the player never download analytics. Where the browser supports it, the
// pipeline runs in a Web Worker so a very large mailbox never freezes the page.

export type DataSource = "demo" | "graph";

export interface Progress {
  stage: "acquiring" | "analysing" | "saving" | "complete";
  percent: number;
  message: string;
  sources?: Record<string, number>;
}

/** The part of a Web Worker the engine uses (a test can supply its own). */
export interface WorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  addEventListener(type: "message", listener: (e: MessageEvent) => void): void;
  addEventListener(type: "error", listener: (e: ErrorEvent) => void): void;
  removeEventListener(type: "message", listener: (e: MessageEvent) => void): void;
}

export interface GenerateRequest {
  source: DataSource;
  period: PeriodChoice;
  preferences: UserPreferences;
  syncToOneDrive?: boolean;
  signal?: AbortSignal;
  onProgress: (p: Progress) => void;
  /** Test hook: supply the worker. Returning undefined runs the pipeline on this thread. */
  workerFactory?: () => WorkerLike | undefined;
}

function defaultWorker(): WorkerLike | undefined {
  if (typeof Worker === "undefined") return undefined;
  try {
    return new Worker(new URL("./pipeline.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
  } catch {
    return undefined;
  }
}

const abortError = () => Object.assign(new Error("Generation cancelled"), { name: "AbortError" });

/** Pipeline progress, as the generate page shows it. */
function toProgress(p: GenerationProgress): Progress | undefined {
  if (p.stage !== "connecting" && p.stage !== "acquiring" && p.stage !== "analysing") return undefined;
  return { stage: p.stage === "connecting" ? "acquiring" : p.stage, percent: p.percent, message: p.message, ...(p.counts ? { sources: p.counts } : {}) };
}

async function runInWorker(worker: WorkerLike, req: GenerateRequest, sources: SourceType[]): Promise<WrappedReport> {
  // Tokens are served from this page: MSAL needs the window for sign-in.
  const auth = req.source === "graph" ? await import("./auth") : undefined;
  const { serveTokens } = await import("./token-bridge");
  return new Promise<WrappedReport>((resolve, reject) => {
    const stopTokens = auth ? serveTokens(worker, auth.browserTokenProvider) : () => {};
    const finish = () => {
      stopTokens();
      worker.removeEventListener("message", onMessage);
      req.signal?.removeEventListener("abort", onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      finish();
      reject(abortError());
    };
    const onMessage = (e: MessageEvent) => {
      const m = e.data as { type?: string; p?: GenerationProgress; report?: WrappedReport; message?: string; name?: string } | undefined;
      if (m?.type === "progress" && m.p) {
        const p = toProgress(m.p);
        if (p) req.onProgress(p);
      } else if (m?.type === "done" && m.report) {
        finish();
        resolve(m.report);
      } else if (m?.type === "error") {
        finish();
        reject(Object.assign(new Error(m.message ?? "The story couldn't be built."), { name: m.name ?? "Error" }));
      }
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", (e: ErrorEvent) => {
      finish();
      reject(new Error(e.message || "The story builder stopped unexpectedly."));
    });
    if (req.signal?.aborted) return onAbort();
    req.signal?.addEventListener("abort", onAbort, { once: true });
    worker.postMessage({ type: "run", settings: { period: req.period, contentAccess: req.preferences.contentAccess, sources }, preferences: req.preferences, demo: req.source === "demo" });
  });
}

async function runInThread(req: GenerateRequest, sources: SourceType[]): Promise<WrappedReport> {
  const [{ runPipeline }, auth] = await Promise.all([import("@workwrapped/pipeline"), req.source === "graph" ? import("./auth") : Promise.resolve(undefined)]);
  return runPipeline({
    settings: { period: req.period, contentAccess: req.preferences.contentAccess, sources },
    preferences: req.preferences,
    ...(auth ? { tokenProvider: auth.browserTokenProvider } : { demo: true }),
    ...(req.signal ? { signal: req.signal } : {}),
    onProgress: (gp) => {
      const p = toProgress(gp);
      if (p) req.onProgress(p);
    },
  });
}

/**
 * The whole pipeline runs in the employee's browser under their own delegated identity:
 * Graph acquisition -> deterministic analytics -> story planning -> private storage.
 * No server ever sees their content.
 */
export async function generateReport(req: GenerateRequest): Promise<WrappedReport> {
  const { onProgress, signal } = req;
  onProgress({ stage: "acquiring", percent: 2, message: req.source === "demo" ? "Building a sample year for a fictional colleague" : "Connecting to Microsoft 365" });
  const sources = (Object.entries(req.preferences.sources) as Array<[SourceType, boolean]>).filter(([, on]) => on).map(([s]) => s);
  const worker = (req.workerFactory ?? defaultWorker)();
  const report = worker ? await runInWorker(worker, req, sources) : await runInThread(req, sources);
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
