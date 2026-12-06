import { useEffect, useMemo, useState } from "react";
import type { UserPreferences } from "@workwrapped/schema";
import { PageHead } from "../components/Brand";
import { browserTimeZone, config, makePeriod, SOURCE_INFO, type PeriodKind } from "../lib/config";
import { defaultPreferences } from "../lib/preferences";
import { loadPreferences, savePreferences } from "../lib/store";
import { go } from "../router";

export interface PendingRun {
  source: "demo" | "graph";
  mode: "analytics" | "standard";
  periodKind: PeriodKind;
  customStart?: string;
  customEnd?: string;
  year?: number;
  preferences: UserPreferences;
  syncToOneDrive: boolean;
}
export const PENDING_KEY = "ww:pending-run";

export function Setup({ source, year, initialMode }: { source: "demo" | "graph"; year?: number; initialMode?: "analytics" | "standard" }) {
  const [prefs, setPrefs] = useState<UserPreferences>(defaultPreferences());
  const [periodKind, setPeriodKind] = useState<PeriodKind>("calendar-year");
  const [customStart, setCustomStart] = useState(`${new Date().getFullYear()}-01-01`);
  const [customEnd, setCustomEnd] = useState(new Date().toISOString().slice(0, 10));
  const [mode, setMode] = useState<"analytics" | "standard">(initialMode ?? "analytics");
  const [sync, setSync] = useState(true);
  const [excluded, setExcluded] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Only true while a sign-in popup is open (inside Teams/Outlook); the button stays usable to retry.
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    loadPreferences().then((p) => p && setPrefs(p)).catch(() => undefined);
  }, []);

  const period = useMemo(
    () => makePeriod(periodKind, { timeZone: browserTimeZone(), start: customStart, end: customEnd, year }),
    [periodKind, customStart, customEnd],
  );
  const toggle = (k: keyof UserPreferences["sources"]) => setPrefs((p) => ({ ...p, sources: { ...p.sources, [k]: !p.sources[k] } }));

  async function start() {
    setError(undefined);
    setBusy(true);
    const preferences: UserPreferences = {
      ...prefs,
      excludedPeople: excluded.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean),
    };
    try {
      await savePreferences(preferences);
      // Saved first: a same-tab sign-in leaves this page and comes back to #/generate.
      const pending: PendingRun = { source, mode, periodKind, customStart, customEnd, year, preferences, syncToOneDrive: sync };
      sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
      if (source === "graph") {
        // Sign-in and Graph code load only for real-data runs, never for the sample year.
        const [{ appUrl, currentAccount, signIn }, { scopesFor }] = await Promise.all([import("../lib/auth"), import("@workwrapped/graph")]);
        if (!(await currentAccount())) {
          setSigningIn(true);
          const outcome = await signIn(scopesFor(preferences), { returnTo: appUrl("generate") });
          if (outcome.kind === "redirecting") return;
        }
      }
      go("generate");
    } catch (e) {
      sessionStorage.removeItem(PENDING_KEY);
      const err = e as Error;
      // Superseded by a newer attempt (the person pressed the button again): nothing to report.
      if (!/interaction_in_progress_cancelled|interactionInProgressCancelled/i.test(`${(err as { errorCode?: string }).errorCode ?? ""} ${err.message}`)) {
        setError(/user_cancelled|popup_window_error|empty_window_error/i.test(err.message) ? "The Microsoft sign-in window was closed or blocked. Allow popups for this site and try again." : err.message);
      }
      setSigningIn(false);
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHead />
      <main className="page-body">
        <h1 className="title">{source === "demo" ? "Explore a sample year" : "Set up your Wrapped"}</h1>
        <p className="lede">
          {source === "demo"
            ? "You'll see the full experience using a fictional colleague, Niamh, at the fictional company Contoso. No Microsoft 365 data is read."
            : "Choose the period and what WorkWrapped may look at. Generation starts only when you press the button, and everything is analysed in this browser."}
        </p>

        {source === "demo" && <p className="callout">Everything you'll see is invented for demonstration. Settings below still change how the sample is analysed.</p>}

        <fieldset>
          <legend>Which period?</legend>
          <div className="choice-row" role="radiogroup">
            {(
              [
                ["calendar-year", `This year so far`],
                ["rolling-12-months", "Last 12 months"],
                ["custom", "Custom dates"],
              ] as const
            ).map(([k, label]) => (
              <label className="choice" key={k}>
                <input type="radio" name="period" checked={periodKind === k} onChange={() => setPeriodKind(k)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {periodKind === "custom" && (
            <div className="actions">
              <label>
                From <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
              </label>
              <label>
                To <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
              </label>
            </div>
          )}
          <p style={{ color: "var(--ink-soft)", margin: "10px 0 0" }}>
            {period.start} to {period.end}, in your time zone ({period.timeZone}).
          </p>
        </fieldset>

        <fieldset>
          <legend>What can WorkWrapped look at?</legend>
          <div className="source-list">
            {(Object.keys(SOURCE_INFO) as Array<keyof typeof SOURCE_INFO>).map((k) => (
              <div className="source" key={k}>
                <strong id={`src-${k}`}>{SOURCE_INFO[k].label}</strong>
                <small>
                  {SOURCE_INFO[k].why} <code>{SOURCE_INFO[k].permission}</code>
                </small>
                <span className="switch">
                  <input type="checkbox" role="switch" aria-labelledby={`src-${k}`} checked={!!prefs.sources[k]} onChange={() => toggle(k)} />
                  <span className="track" />
                </span>
              </div>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>How much detail?</legend>
          <div className="choice-row" role="radiogroup">
            <label className="choice">
              <input type="radio" name="content" checked={prefs.contentAccess === "metadata-and-snippets"} onChange={() => setPrefs({ ...prefs, contentAccess: "metadata-and-snippets" })} />
              <span>Metadata and short previews</span>
            </label>
            <label className="choice">
              <input type="radio" name="content" checked={prefs.contentAccess === "metadata-only"} onChange={() => setPrefs({ ...prefs, contentAccess: "metadata-only" })} />
              <span>Metadata only</span>
            </label>
          </div>
          <p style={{ color: "var(--ink-soft)", margin: "10px 0 0" }}>
            Previews (the first ~250 characters Microsoft 365 already shows in your inbox) help find milestones like "we went live". Metadata only uses subjects, dates
            and people, so fewer achievements can be confirmed. Full message bodies and attachments are never downloaded.
          </p>
        </fieldset>

        <fieldset>
          <legend>Leave anyone out?</legend>
          <label htmlFor="excluded" style={{ display: "block", marginBottom: 6, color: "var(--ink-soft)" }}>
            Email addresses to exclude from your collaborators, separated by commas
          </label>
          <input id="excluded" type="text" style={{ width: "100%" }} value={excluded} onChange={(e) => setExcluded(e.target.value)} placeholder="name@company.com" />
        </fieldset>

        <fieldset>
          <legend>Which version?</legend>
          <div className="choice-row" role="radiogroup">
            <label className="choice">
              <input type="radio" name="mode" checked={mode === "analytics"} onChange={() => setMode("analytics")} />
              <span>Analytics (no AI)</span>
            </label>
            <label className="choice">
              <input type="radio" name="mode" checked={mode === "standard"} onChange={() => setMode("standard")} disabled={source === "demo" || !config.copilotApis} />
              <span>Standard (adds Microsoft 365 Copilot)</span>
            </label>
          </div>
          <p style={{ color: "var(--ink-soft)", margin: "10px 0 0" }}>
            Analytics uses only conventional calculations and costs nothing extra. Standard asks Microsoft 365 Copilot — included with your Copilot licence — to sharpen project
            names and highlights; numbers are never changed by AI. Premium research is a separate, optional step after your Wrapped is ready.
          </p>
        </fieldset>

        {source === "graph" && (
          <fieldset>
            <legend>Keep a copy in your OneDrive?</legend>
            <label className="source" style={{ borderRadius: 18, boxShadow: "inset 0 0 0 1px var(--line)" }}>
              <strong id="sync-l">Save to OneDrive / WorkWrapped</strong>
              <small>Lets the WorkWrapped agent in Microsoft 365 Copilot open your report. Only you can see it, and you can delete it any time.</small>
              <span className="switch">
                <input type="checkbox" role="switch" aria-labelledby="sync-l" checked={sync} onChange={() => setSync(!sync)} />
                <span className="track" />
              </span>
            </label>
          </fieldset>
        )}

        {signingIn && (
          <p className="callout" role="status">
            Finish signing in in the Microsoft window. If you closed it, press the button again.
          </p>
        )}
        {error && (
          <p className="callout error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="btn btn-primary" onClick={start} disabled={(busy && !signingIn) || !Object.values(prefs.sources).some(Boolean)}>
            {source === "demo" ? "Generate the sample Wrapped" : "Sign in and generate my Wrapped"}
          </button>
          <a className="btn btn-quiet" href="#/">
            Back
          </a>
        </div>
      </main>
    </div>
  );
}
