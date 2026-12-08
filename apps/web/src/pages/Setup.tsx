import { useEffect, useMemo, useState } from "react";
import type { UserPreferences } from "@workwrapped/schema";
import { PageHead } from "../components/Brand";
import { periodPresets, resolvePeriodChoice, type PeriodRequest } from "@workwrapped/pipeline/period";
import { browserTimeZone, SOURCE_INFO } from "../lib/config";
import { defaultPreferences } from "../lib/preferences";
import { loadPreferences, savePreferences } from "../lib/store";
import { go } from "../router";

export interface PendingRun {
  source: "demo" | "graph";
  /** What the person chose; resolved again (with validation) when generation starts. */
  period: PeriodRequest;
  preferences: UserPreferences;
  syncToOneDrive: boolean;
}
export const PENDING_KEY = "ww:pending-run";

export function Setup({ source, year }: { source: "demo" | "graph"; year?: number }) {
  const [prefs, setPrefs] = useState<UserPreferences>(defaultPreferences());
  // A ?year= link (from the Copilot agent) for a year the presets don't cover is offered as that calendar year.
  const presets = useMemo(() => {
    const list = periodPresets();
    return year && !list.some((p) => p.request.year === year) ? [...list, { id: `year-${year}`, label: String(year), detail: `January – December ${year}`, request: { year } }] : list;
  }, [year]);
  const [choice, setChoice] = useState<string>(() => (year !== undefined ? presets.find((p) => p.request.year === year)?.id : undefined) ?? "this-year");
  const [customStart, setCustomStart] = useState(`${year ?? new Date().getFullYear()}-01-01`);
  const [customEnd, setCustomEnd] = useState(year ? `${year}-12-31` : new Date().toISOString().slice(0, 10));
  const [customName, setCustomName] = useState("");
  const [sync, setSync] = useState(true);
  const [excluded, setExcluded] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Only true while a sign-in popup is open (inside Teams/Outlook); the button stays usable to retry.
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    loadPreferences().then((p) => p && setPrefs(p)).catch(() => undefined);
  }, []);

  const request: PeriodRequest = useMemo(
    () => (choice === "custom" ? { from: customStart, to: customEnd, ...(customName.trim() ? { name: customName } : {}) } : (presets.find((p) => p.id === choice)?.request ?? {})),
    [choice, customStart, customEnd, customName, presets],
  );
  const resolved = useMemo(() => resolvePeriodChoice(request), [request]);
  const toggle = (k: keyof UserPreferences["sources"]) => setPrefs((p) => ({ ...p, sources: { ...p.sources, [k]: !p.sources[k] } }));

  async function start() {
    setError(undefined);
    if (!resolved.ok) {
      setError(resolved.error);
      return;
    }
    setBusy(true);
    const preferences: UserPreferences = {
      ...prefs,
      excludedPeople: excluded.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean),
    };
    try {
      await savePreferences(preferences);
      // Saved first: a same-tab sign-in leaves this page and comes back to #/generate.
      const pending: PendingRun = { source, period: request, preferences, syncToOneDrive: sync };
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
            {[...presets.map((p) => [p.id, p.label, p.detail] as const), ["custom", "Custom dates", "Any dates, up to two years"] as const].map(([id, label, detail]) => (
              <label className="choice" key={id} title={detail}>
                <input type="radio" name="period" checked={choice === id} onChange={() => setChoice(id)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {choice === "custom" && (
            <div className="actions">
              <label>
                From <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
              </label>
              <label>
                To <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
              </label>
              <label>
                Name it (optional){" "}
                <input type="text" maxLength={60} value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Promotion period" />
              </label>
            </div>
          )}
          <p style={{ color: resolved.ok ? "var(--ink-soft)" : "var(--danger, #b00020)", margin: "10px 0 0" }} role={resolved.ok ? undefined : "alert"}>
            {resolved.ok ? `${resolved.period.label}: ${resolved.period.start} to ${resolved.period.end}, in your time zone (${browserTimeZone()}).` : resolved.error}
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
          <button className="btn btn-primary" onClick={start} disabled={(busy && !signingIn) || !resolved.ok || !Object.values(prefs.sources).some(Boolean)}>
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
