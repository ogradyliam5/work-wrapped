import { useEffect, useMemo, useRef, useState } from "react";
import { periodPresets, resolvePeriodChoice, type PeriodRequest } from "@workwrapped/pipeline/period";
import type { JobState } from "../src/generation/jobs";
import type { AppView, SetupPayload } from "../src/tools";

/**
 * The MCP App's views around the story: choosing what to build (setup), following a build
 * (progress) and asking for a missing permission (consent). No <form> elements: hosts sandbox
 * the widget without allow-forms, so every action is a plain button.
 */

export type ToolResultLike = {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
};

export type CallTool = (name: string, args: Record<string, unknown>) => Promise<ToolResultLike>;
/** Hands a tool result back to the bridge, which picks the next view (progress, consent or the story). */
export type ShowResult = (result: ToolResultLike) => void;

type Detail = SetupPayload["detail"];
type ConsentPayload = Extract<AppView, { view: "consent" }>["consent"];

const textOf = (r: ToolResultLike) => r.content?.find((c) => c.type === "text" && typeof c.text === "string")?.text;
const nf = (n: number) => n.toLocaleString("en-GB");

const DETAIL: Record<Detail, { label: string; help: string }> = {
  "metadata-only": { label: "Metadata only (recommended)", help: "Dates, subjects, people and counts. Message text and previews are never read." },
  "metadata-and-snippets": { label: "Metadata plus short previews", help: "Also reads the short preview Microsoft 365 shows for a message, to spot milestones. Full messages and attachments are never downloaded." },
};

const STAGE_LABEL: Record<string, string> = {
  queued: "Waiting to start",
  connecting: "Connecting as you",
  acquiring: "Reading your year",
  analysing: "Finding your story",
  saving: "Saving your story",
  complete: "Your story is ready",
  failed: "The build stopped",
  cancelled: "Build cancelled",
};

const CUSTOM = "custom";
const ACTIVE = new Set(["queued", "connecting", "acquiring", "analysing", "saving"]);

function Mark({ busy }: { busy?: boolean }) {
  return (
    <div className={busy ? "wwapp-mark wwapp-mark--busy" : "wwapp-mark"} aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

export function SetupView({ setup, call, show }: { setup: SetupPayload; call: CallTool; show: ShowResult }) {
  const today = useMemo(() => new Date(`${setup.today}T12:00:00Z`), [setup.today]);
  const presets = useMemo(() => periodPresets(today), [today]);
  const [periodId, setPeriodId] = useState(presets[0]?.id ?? CUSTOM);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(setup.today);
  const [name, setName] = useState("");
  const [detail, setDetail] = useState<Detail>(setup.detail);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  const custom = periodId === CUSTOM;
  const request: PeriodRequest | undefined = custom
    ? from
      ? { from, ...(to ? { to } : {}), ...(name.trim() ? { name: name.trim() } : {}) }
      : undefined
    : presets.find((p) => p.id === periodId)?.request;
  const check = request ? resolvePeriodChoice(request, today) : undefined;
  const periodProblem = custom && check && !check.ok ? check.error : undefined;
  const ready = !!request && !!check?.ok;

  const start = async () => {
    if (!request || busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const r = await call("start_generation", { period: request, detail });
      if (r.isError) setProblem(textOf(r) ?? "The build couldn't start. Please try again.");
      else show(r);
    } catch {
      setProblem("Couldn't reach WorkWrapped. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wwapp-panel wwapp-setup" aria-labelledby="wwapp-setup-title">
      <header className="wwapp-hero">
        <Mark />
        <div>
          <h2 id="wwapp-setup-title">Build your WorkWrapped here</h2>
          <p>A private story of a stretch of your work, built from your own Microsoft 365 activity under your sign-in, with no need to leave Copilot. It's saved only to your OneDrive.</p>
        </div>
      </header>

      <fieldset>
        <legend>Which period?</legend>
        <div className="wwapp-choices">
          {presets.map((p) => (
            <label key={p.id} className="wwapp-choice">
              <input type="radio" name="wwapp-period" checked={periodId === p.id} onChange={() => setPeriodId(p.id)} />
              <span>
                <strong>{p.label}</strong>
                <span className="wwapp-help">{p.detail}</span>
              </span>
            </label>
          ))}
          <label className="wwapp-choice">
            <input type="radio" name="wwapp-period" checked={custom} onChange={() => setPeriodId(CUSTOM)} />
            <span>
              <strong>Choose dates</strong>
              <span className="wwapp-help">From a week to two years, such as a review cycle or the time since a promotion.</span>
            </span>
          </label>
        </div>
        {custom ? (
          <div className="wwapp-custom">
            <label>
              <span>From</span>
              <input type="date" value={from} max={to || setup.today} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              <span>To</span>
              <input type="date" value={to} min={from || undefined} max={setup.today} onChange={(e) => setTo(e.target.value)} />
            </label>
            <label className="wwapp-custom-name">
              <span>Name it (optional)</span>
              <input type="text" value={name} maxLength={60} placeholder="e.g. Promotion period" onChange={(e) => setName(e.target.value)} />
            </label>
          </div>
        ) : null}
        {periodProblem ? (
          <p className="wwapp-error" role="alert">
            {periodProblem}
          </p>
        ) : null}
      </fieldset>

      <fieldset>
        <legend>How much detail?</legend>
        <div className="wwapp-choices">
          {(Object.keys(DETAIL) as Detail[]).map((k) => (
            <label key={k} className="wwapp-choice">
              <input type="radio" name="wwapp-detail" checked={detail === k} onChange={() => setDetail(k)} />
              <span>
                <strong>{DETAIL[k].label}</strong>
                <span className="wwapp-help">{DETAIL[k].help}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <p className="wwapp-help">Counts describe activity, not productivity. Meeting time is time scheduled in your calendar, not attendance.</p>
      {problem ? (
        <p className="wwapp-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="wwapp-row">
        <button type="button" className="wwapp-btn wwapp-btn-primary" disabled={busy || !ready} onClick={() => void start()}>
          {busy ? "Starting…" : custom && name.trim() ? `Build my ${name.trim()} story` : "Build my story"}
        </button>
      </div>
    </section>
  );
}

export function ProgressView({ job: initial, call, show, onRestart }: { job: JobState; call: CallTool; show: ShowResult; onRestart: () => void }) {
  const [job, setJob] = useState(initial);
  const [offline, setOffline] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const showRef = useRef(show);
  showRef.current = show;
  const active = ACTIVE.has(job.stage);
  const stopped = job.stage === "failed" || job.stage === "cancelled";

  useEffect(() => {
    let stop = false;
    void (async () => {
      let current = initial;
      let misses = 0;
      while (!stop && ACTIVE.has(current.stage)) {
        try {
          // Short waits keep the bar moving and each call well inside the host's time limit.
          const r = await call("get_generation_status", { jobId: current.jobId, waitSeconds: 5 });
          if (r.isError) throw new Error(textOf(r) ?? "status failed");
          const sc = r.structuredContent as { found?: boolean; job?: JobState; consentRequired?: boolean } | undefined;
          if (sc?.consentRequired) {
            if (!stop) showRef.current(r);
            return;
          }
          if (sc?.found === false) {
            // Forgotten (expired, or deleted with the person's data): nothing more to follow.
            current = { ...current, stage: "failed", message: "That build is no longer running. Start again." };
            if (!stop) setJob(current);
            return;
          }
          if (sc?.job) {
            current = sc.job;
            if (!stop) setJob(sc.job);
          }
          misses = 0;
          if (!stop) setOffline(false);
        } catch {
          misses++;
          if (!stop) setOffline(true);
          await new Promise((res) => setTimeout(res, Math.min(10_000, 500 * 2 ** misses)));
        }
      }
      if (!stop && current.stage === "complete" && current.reportId) {
        try {
          showRef.current(await call("open_wrapped", { reportId: current.reportId }));
        } catch {
          if (!stop) setOffline(true);
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [call, initial]);

  const cancel = async () => {
    setCancelling(true);
    try {
      const r = await call("cancel_generation", { jobId: job.jobId });
      const next = (r.structuredContent as { job?: JobState } | undefined)?.job;
      if (next) setJob(next);
    } catch {
      setOffline(true);
    } finally {
      setCancelling(false);
    }
  };

  const counts = Object.entries(job.counts).filter(([, v]) => v > 0);
  return (
    <section className="wwapp-panel wwapp-progress" aria-labelledby="wwapp-progress-title">
      <header className="wwapp-hero">
        <Mark busy={active} />
        <div>
          <h2 id="wwapp-progress-title">{STAGE_LABEL[job.stage] ?? job.stage}</h2>
          <p aria-live="polite" role={stopped ? "alert" : undefined} className={job.stage === "failed" ? "wwapp-error" : undefined}>
            {stopped ? (job.error?.message ?? job.message) : job.message}
          </p>
        </div>
      </header>
      <div className="wwapp-bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.percent}>
        <div className="wwapp-bar-fill" style={{ width: `${job.percent}%` }} />
      </div>
      {counts.length ? (
        <dl className="wwapp-counts">
          {counts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{nf(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {active ? <p className="wwapp-help">You can close this and ask for your story later.</p> : null}
      {offline ? <p className="wwapp-help">Reconnecting…</p> : null}
      <div className="wwapp-row">
        {active ? (
          <button type="button" className="wwapp-btn" disabled={cancelling} onClick={() => void cancel()}>
            {cancelling ? "Cancelling…" : "Cancel"}
          </button>
        ) : null}
        {stopped ? (
          <button type="button" className="wwapp-btn wwapp-btn-primary" onClick={onRestart}>
            Start again
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function ConsentView({ consent, openLink, onRestart }: { consent: ConsentPayload; openLink?: (url: string) => void; onRestart: () => void }) {
  return (
    <section className="wwapp-panel wwapp-consent" aria-labelledby="wwapp-consent-title">
      <header className="wwapp-hero">
        <Mark />
        <div>
          <h2 id="wwapp-consent-title">One permission first</h2>
          <p>{consent.message}</p>
        </div>
      </header>
      <ul className="wwapp-scopes">
        {consent.scopes.map((s) => (
          <li key={s}>
            <code>{s}</code>
          </li>
        ))}
      </ul>
      <p className="wwapp-help">Microsoft shows you exactly what's asked; you can withdraw it at any time.</p>
      <div className="wwapp-row">
        {openLink ? (
          <button type="button" className="wwapp-btn wwapp-btn-primary" onClick={() => openLink(consent.url)}>
            Give permission
          </button>
        ) : (
          <p className="wwapp-help wwapp-link">{consent.url}</p>
        )}
        <button type="button" className="wwapp-btn" onClick={onRestart}>
          I've approved it, start again
        </button>
      </div>
    </section>
  );
}
