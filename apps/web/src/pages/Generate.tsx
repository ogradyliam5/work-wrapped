import { useEffect, useRef, useState } from "react";
import { generateReport, type Progress } from "../lib/engine";
import { browserTimeZone, makePeriod } from "../lib/config";
import { PENDING_KEY, type PendingRun } from "./Setup";
import { go } from "../router";

const STAGES: Array<[Progress["stage"], string]> = [
  ["acquiring", "Reading your year"],
  ["analysing", "Finding projects, milestones and collaborators"],
  ["enriching", "Sharpening highlights"],
  ["saving", "Saving privately"],
  ["complete", "Ready"],
];

export function Generate() {
  const [progress, setProgress] = useState<Progress>({ stage: "acquiring", percent: 0, message: "Starting" });
  const [counts, setCounts] = useState<Record<string, number>>();
  const [error, setError] = useState<string>();
  const [source, setSource] = useState<PendingRun["source"]>("demo");
  const controller = useRef<AbortController>(undefined);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) {
      go("");
      return;
    }
    const pending = JSON.parse(raw) as PendingRun;
    setSource(pending.source);
    controller.current = new AbortController();
    const period = makePeriod(pending.periodKind, { timeZone: browserTimeZone(), start: pending.customStart, end: pending.customEnd, year: pending.year });
    generateReport({
      source: pending.source,
      mode: pending.mode,
      period,
      preferences: pending.preferences,
      syncToOneDrive: pending.syncToOneDrive,
      signal: controller.current.signal,
      onProgress: (p) => {
        setProgress(p);
        if (p.sources) setCounts(p.sources);
      },
    })
      .then((report) => {
        sessionStorage.removeItem(PENDING_KEY);
        setTimeout(() => go(`wrapped/${report.reportId}`), 600);
      })
      .catch((e: Error) => setError(e.name === "AbortError" ? "Generation cancelled. Nothing was saved." : e.message));
  }, []);

  const activeIndex = STAGES.findIndex(([s]) => s === progress.stage);
  return (
    <main className="progress-stage">
      <div className="progress-card" aria-live="polite">
        <h1>{error ? "That didn't finish" : progress.stage === "complete" ? "Your Wrapped is ready" : "Wrapping up your year"}</h1>
        <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.percent)} aria-label="Generation progress">
          <div style={{ width: `${progress.percent}%` }} />
        </div>
        <ol className="steps">
          {STAGES.map(([stage, label], i) => (
            <li key={stage} className={i < activeIndex ? "done" : i === activeIndex ? "active" : ""}>
              {i === activeIndex ? progress.message : label}
            </li>
          ))}
        </ol>
        {counts && (
          <dl className="counts">
            {Object.entries(counts)
              .filter(([, v]) => v > 0)
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v.toLocaleString()}</dd>
                </div>
              ))}
          </dl>
        )}
        {error ? (
          <>
            <p className="callout error" style={{ color: "var(--ink)" }} role="alert">
              {error}
            </p>
            <div className="actions">
              <a className="btn btn-primary" href={`#/setup?source=${source}`}>
                Change settings and try again
              </a>
            </div>
          </>
        ) : (
          progress.stage !== "complete" && (
            <div className="actions">
              <button className="btn btn-ghost" onClick={() => controller.current?.abort()}>
                Cancel
              </button>
            </div>
          )
        )}
      </div>
    </main>
  );
}
