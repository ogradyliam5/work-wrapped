import { useEffect, useState } from "react";
import { config, signInAvailable } from "../lib/config";
import { listReports, type ReportSummary } from "../lib/store";
import { Wordmark, YearMark } from "../components/Brand";

export function Landing() {
  const [recent, setRecent] = useState<ReportSummary[]>([]);
  useEffect(() => {
    listReports().then(setRecent).catch(() => setRecent([]));
  }, []);
  const year = String(new Date().getFullYear());
  const canSignIn = signInAvailable();

  return (
    <main>
      <section className="landing">
        <div className="landing-top">
          <Wordmark />
          {recent[0] && (
            <a className="btn btn-ghost" href={`#/report/${recent[0].reportId}`}>
              Open my last Wrapped
            </a>
          )}
        </div>
        <div className="hero">
          <YearMark year={year} />
          <div className="hero-copy">
            <h1 className="tagline">
              <span>Your work.</span>
              <span>Your impact.</span>
              <span>Your year.</span>
            </h1>
            <div style={{ display: "grid", gap: 16 }}>
              <p className="hero-note">
                A lot happened this year. See your biggest achievements, top projects, the people you worked with and the moments
                worth remembering — told as a story, built from your own Microsoft 365.
              </p>
              <div className="hero-actions">
                {canSignIn ? (
                  <a className="btn btn-primary" href="#/setup?source=graph">
                    Generate my Wrapped
                  </a>
                ) : null}
                <a className={canSignIn ? "btn btn-ghost" : "btn btn-primary"} href="#/setup?source=demo">
                  Try it with a sample year
                </a>
              </div>
              {!canSignIn && (
                <p className="hero-note" style={{ fontSize: "0.9rem" }}>
                  Sign-in isn't set up on this copy yet, so you can explore with a fictional colleague's year.
                </p>
              )}
            </div>
          </div>
        </div>
      </section>
      <section className="promises" aria-label="How your data is handled">
        <div>
          <h2>It runs in your browser</h2>
          <p>Your mail, chats and calendar are read with your own sign-in and analysed on this device. No WorkWrapped server sees them.</p>
        </div>
        <div>
          <h2>You choose the sources</h2>
          <p>Turn off anything you'd rather leave out, or keep it to metadata only. Every number says how it was counted.</p>
        </div>
        <div>
          <h2>Nothing is shared until you say so</h2>
          <p>Your Wrapped is private. Pick exactly which slides to export, and delete everything whenever you like.</p>
        </div>
      </section>
      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-h">
          <h2 id="recent-h" className="section" style={{ marginTop: 0 }}>
            Your Wrapped reports
          </h2>
          <ul>
            {recent.map((r) => (
              <li key={r.reportId}>
                <a href={`#/report/${r.reportId}`}>
                  <span>
                    <strong>{r.periodLabel}</strong> for {r.firstName}
                    {r.source === "demo" ? " (sample data)" : ""}
                  </span>
                  <span style={{ color: "var(--ink-soft)" }}>{new Date(r.updatedAt).toLocaleDateString()}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {config.hosted && config.addToOrganisationUrl && (
        <section className="for-admins" aria-labelledby="admins-h">
          <h2 id="admins-h">For admins: add WorkWrapped to your organisation</h2>
          <p>
            One click: Microsoft shows you exactly what WorkWrapped asks to read and lets you approve it for everyone in your
            organisation. Then each person signs in with their own work account, and their data goes straight from Microsoft
            to their own browser. This server only serves the page.
          </p>
          <a className="btn btn-primary" href={config.addToOrganisationUrl}>
            Add WorkWrapped to your organisation
          </a>
          <p className="for-admins__note">
            You need to be a Global, Cloud Application or Application Administrator. To remove it later, delete WorkWrapped
            from Enterprise applications in the Microsoft Entra admin center.
          </p>
        </section>
      )}
      {config.hosted && (
        <footer className="site-footer">
          {config.operatorName ? <span>Run by {config.operatorName}.</span> : null}
          <a href="privacy.html">Privacy</a>
          <a href="terms.html">Terms</a>
          {config.operatorContactUrl ? <a href={config.operatorContactUrl}>Contact {config.operatorName || "us"}</a> : null}
        </footer>
      )}
    </main>
  );
}
