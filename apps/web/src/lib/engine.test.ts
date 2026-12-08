import { UserPreferences, type WrappedReport } from "@workwrapped/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerLike } from "./engine";

const saveReport = vi.fn(async () => {});
vi.mock("./store", () => ({ saveReport: (...args: unknown[]) => saveReport(...(args as [])) }));

type Listener = (e: { data: unknown }) => void;

/** A stand-in for a Web Worker whose replies are scripted per message. */
class FakeWorker {
  readonly listeners: Record<"message" | "error", Listener[]> = { message: [], error: [] };
  readonly posted: unknown[] = [];
  terminated = false;
  constructor(private readonly script: (w: FakeWorker, message: unknown) => void) {}
  postMessage(message: unknown) {
    this.posted.push(message);
    queueMicrotask(() => this.script(this, message));
  }
  addEventListener(type: "message" | "error", listener: Listener) {
    this.listeners[type].push(listener);
  }
  removeEventListener(type: "message" | "error", listener: Listener) {
    this.listeners[type] = this.listeners[type].filter((l) => l !== listener);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: unknown) {
    for (const l of [...this.listeners.message]) l({ data });
  }
}

const request = () => ({
  source: "demo" as const,
  period: { kind: "calendar-year" as const, start: "2026-01-01", end: "2026-12-06", label: "2026" },
  preferences: UserPreferences.parse({ userId: "me" }),
});

afterEach(() => saveReport.mockClear());

describe("generateReport in a worker", () => {
  it("runs the pipeline in a worker and saves the result on the main thread", async () => {
    const { generateReport } = await import("./engine");
    const report = { reportId: "rep-1", slides: [] } as unknown as WrappedReport;
    const worker = new FakeWorker((w, m) => {
      if ((m as { type?: string }).type !== "run") return;
      w.reply({ type: "progress", p: { stage: "analysing", percent: 75, message: "Finding projects" } });
      w.reply({ type: "done", report });
    });
    const stages: string[] = [];
    const out = await generateReport({ ...request(), onProgress: (p) => stages.push(p.stage), workerFactory: () => worker as unknown as WorkerLike });
    expect(out).toBe(report);
    expect(stages).toContain("analysing");
    expect(stages.at(-1)).toBe("complete");
    expect(saveReport).toHaveBeenCalledTimes(1);
    expect(worker.terminated).toBe(true);
    expect(worker.posted[0]).toMatchObject({ type: "run", demo: true });
  });

  it("cancels a worker run: terminates it, saves nothing, rejects with AbortError", async () => {
    const { generateReport } = await import("./engine");
    const worker = new FakeWorker(() => {});
    const ctrl = new AbortController();
    const running = generateReport({ ...request(), signal: ctrl.signal, onProgress: () => {}, workerFactory: () => worker as unknown as WorkerLike });
    await new Promise((r) => setTimeout(r, 0));
    ctrl.abort();
    const err = await running.then(() => undefined, (e: Error) => e);
    expect(err?.name).toBe("AbortError");
    expect(worker.terminated).toBe(true);
    expect(saveReport).not.toHaveBeenCalled();
  });
});
