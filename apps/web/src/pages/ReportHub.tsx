import { useEffect, useMemo, useState } from "react";
import type { EventCandidate, ReportingPeriod, WrappedReport } from "@workwrapped/schema";
import { periodWords } from "@workwrapped/story";
import { PageHead } from "../components/Brand";
import { OutdatedStory } from "../components/Outdated";
import { deleteReportLocally, isOutdated, loadReport, loadVersions, reportSource, saveReport } from "../lib/store";
import { chooseDefiningAchievement, editEvent, hideProject, mergeProjects, renameProject, setEventReview } from "../lib/review";
import { go } from "../router";

/** "Niamh's 2026", "Niamh's last 12 months", "Niamh's promotion period". */
export function hubTitle(firstName: string, period: Pick<ReportingPeriod, "kind" | "label" | "end"> & { name?: string }): string {
  return `${firstName}'s ${periodWords(period).bare}`;
}

const TABS = [
  ["highlights", "Highlights"],
  ["projects", "Projects"],
  ["sources", "Sources and definitions"],
  ["versions", "Versions"],
  ["privacy", "Privacy and data"],
] as const;

const CONFIDENCE_LABEL: Record<EventCandidate["confidence"], string> = {
  confirmed: "Confirmed",
  likely: "Likely",
  possible: "Possible — check the evidence",
  unverified: "Unverified",
  contradicted: "Contradicted",
};

const PROVENANCE_BADGE: Record<string, [string, string]> = {
  deterministic: ["", "Calculated"],
  heuristic: ["", "Inferred"],
  "included-ai": ["ai", "Copilot"],
  "premium-ai": ["premium", "Premium research"],
  user: ["user", "Edited by you"],
};

function download(name: string, text: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function ReportHub({ reportId, tab }: { reportId: string; tab: string }) {
  const [report, setReport] = useState<WrappedReport>();
  const [source, setSource] = useState<"demo" | "graph">("demo");
  const [missing, setMissing] = useState(false);
  const [outdated, setOutdated] = useState(false);
  useEffect(() => {
    loadReport(reportId).then((r) => (isOutdated(r) ? setOutdated(true) : r ? setReport(r) : setMissing(true)));
    reportSource(reportId).then(setSource);
  }, [reportId]);

  async function commit(next: WrappedReport) {
    await saveReport(next, source);
    setReport(next);
  }

  if (outdated)
    return (
      <div className="page">
        <PageHead />
        <OutdatedStory source={source} />
      </div>
    );
  if (missing)
    return (
      <div className="page">
        <PageHead />
        <main className="page-body">
          <h1 className="title">This Wrapped isn't on this device</h1>
          <a className="btn btn-primary" href="#/">
            Go to WorkWrapped
          </a>
        </main>
      </div>
    );
  if (!report) return <div className="page" aria-busy="true" />;

  const active = TABS.some(([k]) => k === tab) ? tab : "highlights";
  return (
    <div className="page">
      <section className="hub-hero">
        <div className="hub-hero-inner">
          <PageHeadInline />
          <div>
            <h1>
              {hubTitle(report.user.firstName, report.period)}
            </h1>
            <p className="hub-meta">
              {modeLabel(report)} {source === "demo" && <span className="badge warn">Sample data</span>} Version {report.version}, updated{" "}
              {new Date(report.updatedAt).toLocaleString()}
            </p>
          </div>
          <div className="hero-actions">
            <a className="btn btn-primary" href={`#/wrapped/${reportId}`}>
              Play my Wrapped
            </a>
            <a className="btn btn-ghost" href={`#/export/${reportId}`}>
              Share highlights
            </a>
          </div>
          <div className="tabs" role="tablist" aria-label="Report sections">
            {TABS.map(([k, label]) => (
              <button key={k} role="tab" aria-selected={active === k} onClick={() => go(`report/${reportId}?tab=${k}`)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>
      <main className="hub-body" role="tabpanel">
        {active === "highlights" && <Highlights report={report} commit={commit} />}
        {active === "projects" && <Projects report={report} commit={commit} />}
        {active === "sources" && <Sources report={report} />}
        {active === "versions" && <Versions report={report} />}
        {active === "privacy" && <Privacy report={report} source={source} />}
      </main>
    </div>
  );
}

function PageHeadInline() {
  return (
    <div style={{ display: "flex", justifyContent: "space-between" }}>
      <a href="#/" style={{ textDecoration: "none" }} aria-label="WorkWrapped home">
        <span className="wordmark">WorkWrapped</span>
      </a>
    </div>
  );
}

function modeLabel(r: WrappedReport) {
  const premium = r.providersApplied.find((p) => p === "cowork" || p === "copilot-harness");
  if (premium) return <span className="badge premium">Premium ({premium === "cowork" ? "Cowork" : "Copilot harness"})</span>;
  if (r.providersApplied.some((p) => p.startsWith("copilot"))) return <span className="badge ai">Standard (Copilot)</span>;
  return <span className="badge">Analytics</span>;
}

function EvidenceList({ report, ids }: { report: WrappedReport; ids: string[] }) {
  const items = report.evidence.filter((e) => ids.includes(e.id));
  if (!items.length) return null;
  return (
    <details>
      <summary>Evidence ({items.length})</summary>
      <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
        {items.map((e) => (
          <div className="evidence" key={e.id}>
            <strong>{e.title ?? e.sourceType}</strong> · {new Date(e.occurredAt).toLocaleDateString()} · you {e.authorRelationship === "authored" ? "wrote this" : `were ${e.authorRelationship}`}
            {e.excerpt && <div>“{e.excerpt}”</div>}
            {e.link && (
              <div>
                <a href={e.link} target="_blank" rel="noopener noreferrer">
                  Open in Microsoft 365
                </a>
              </div>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}

function Highlights({ report, commit }: { report: WrappedReport; commit: (r: WrappedReport) => Promise<void> }) {
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState({ title: "", personalContribution: "" });
  const achievementIds = new Set(report.achievements.map((a) => a.eventId));
  const events = useMemo(
    () =>
      report.events
        .filter((e) => (showAll ? e.assertion === "completed" || e.reviewState !== "pending" : achievementIds.has(e.id)))
        .sort((a, b) => b.importance - a.importance),
    [report, showAll],
  );
  const definingId = report.achievements.find((a) => a.rank === 1)?.eventId;
  return (
    <>
      <p className="lede">
        These are the moments WorkWrapped found and how sure it is about each. Hide anything that isn't right, fix a title, or pick the achievement that defined your
        year. Your changes are kept as your own corrections.
      </p>
      <div className="actions" style={{ marginTop: 0, marginBottom: 16 }}>
        <label className="choice">
          <input type="checkbox" checked={showAll} onChange={() => setShowAll(!showAll)} />
          <span>Show all {report.funnel.candidateEvents} candidates, not just highlights</span>
        </label>
      </div>
      <ul className="list">
        {events.map((e) => {
          const [cls, label] = PROVENANCE_BADGE[e.provenance] ?? ["", e.provenance];
          return (
            <li className="item" key={e.id}>
              <div className="item-head">
                <h3>{e.title}</h3>
                <span>
                  {e.id === definingId && <span className="badge premium">Defining achievement</span>}
                  <span className={`badge ${cls}`}>{label}</span>
                  <span className={`badge ${e.confidence === "possible" || e.confidence === "unverified" ? "warn" : ""}`}>{CONFIDENCE_LABEL[e.confidence]}</span>
                </span>
              </div>
              <p>
                {new Date(e.date).toLocaleDateString(undefined, { day: "numeric", month: "long" })} · {e.type.replace(/-/g, " ")}
                {e.projectId ? ` · ${report.projects.find((p) => p.id === e.projectId)?.name ?? ""}` : ""}
              </p>
              {editing === e.id ? (
                <div style={{ display: "grid", gap: 8 }}>
                  <label>
                    Title <input type="text" style={{ width: "100%" }} value={draft.title} onChange={(ev) => setDraft({ ...draft, title: ev.target.value })} />
                  </label>
                  <label>
                    Your contribution{" "}
                    <input type="text" style={{ width: "100%" }} value={draft.personalContribution} onChange={(ev) => setDraft({ ...draft, personalContribution: ev.target.value })} />
                  </label>
                  <div className="row">
                    <button className="btn btn-primary" onClick={async () => { await commit(editEvent(report, e.id, draft)); setEditing(undefined); }}>
                      Save changes
                    </button>
                    <button className="btn btn-quiet" onClick={() => setEditing(undefined)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <p>{e.personalContribution ?? e.description}</p>
              )}
              {e.uncertainties.length > 0 && <p style={{ fontSize: "0.9rem" }}>Still uncertain: {e.uncertainties.join(" ")}</p>}
              <EvidenceList report={report} ids={e.evidenceIds} />
              <div className="row">
                {e.reviewState === "hidden" ? (
                  <button className="btn btn-quiet" onClick={() => commit(setEventReview(report, e.id, "pending"))}>
                    Show again
                  </button>
                ) : (
                  <>
                    <button className="btn btn-quiet" onClick={() => commit(setEventReview(report, e.id, "accepted"))} disabled={e.reviewState === "accepted"}>
                      {e.reviewState === "accepted" ? "Confirmed by you" : "This is right"}
                    </button>
                    <button className="btn btn-quiet" onClick={() => { setEditing(e.id); setDraft({ title: e.title, personalContribution: e.personalContribution ?? "" }); }}>
                      Edit
                    </button>
                    <button className="btn btn-quiet" onClick={() => commit(setEventReview(report, e.id, "hidden"))}>
                      Hide
                    </button>
                    {e.id !== definingId && e.confidence !== "contradicted" && (
                      <button className="btn btn-quiet" onClick={() => commit(chooseDefiningAchievement(report, e.id))}>
                        Make this my defining achievement
                      </button>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
        {events.length === 0 && <li className="item">No highlights yet. Try showing all candidates.</li>}
      </ul>
    </>
  );
}

function Projects({ report, commit }: { report: WrappedReport; commit: (r: WrappedReport) => Promise<void> }) {
  const [names, setNames] = useState<Record<string, string>>({});
  const visible = report.projects.filter((p) => p.status !== "merged").sort((a, b) => b.score - a.score);
  return (
    <>
      <p className="lede">Projects are inferred from subjects, meeting series, channels and files. Rename them, merge two that are really one, or hide any you don't want in your story.</p>
      <ul className="list">
        {visible.map((p) => (
          <li className="item" key={p.id} style={{ opacity: p.status === "hidden" ? 0.55 : 1 }}>
            <div className="item-head">
              <h3>{p.name}</h3>
              <span>
                <span className={`badge ${PROVENANCE_BADGE[p.provenance]?.[0] ?? ""}`}>{p.status === "inferred" ? "Inferred" : p.status === "hidden" ? "Hidden" : "Confirmed"}</span>
                <span className="badge">{Math.round(p.share * 100)}% of project activity</span>
              </span>
            </div>
            <p>
              Active {new Date(p.firstActivity).toLocaleDateString(undefined, { month: "short" })} to {new Date(p.lastActivity).toLocaleDateString(undefined, { month: "short" })} ·{" "}
              {p.collaboratorIds.length} collaborators · keywords: {p.keywords.slice(0, 6).join(", ")}
            </p>
            <div className="row">
              <input type="text" aria-label={`New name for ${p.name}`} placeholder="New name" value={names[p.id] ?? ""} onChange={(e) => setNames({ ...names, [p.id]: e.target.value })} />
              <button className="btn btn-quiet" disabled={!names[p.id]?.trim()} onClick={() => commit(renameProject(report, p.id, names[p.id]!.trim()))}>
                Rename
              </button>
              <button className="btn btn-quiet" onClick={() => commit(hideProject(report, p.id, p.status !== "hidden"))}>
                {p.status === "hidden" ? "Show" : "Hide"}
              </button>
              <select aria-label={`Merge ${p.name} into`} defaultValue="" onChange={(e) => e.target.value && commit(mergeProjects(report, p.id, e.target.value))}>
                <option value="">Merge into…</option>
                {visible.filter((o) => o.id !== p.id).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Sources({ report }: { report: WrappedReport }) {
  return (
    <>
      <h2 className="section" style={{ marginTop: 0 }}>
        What was read
      </h2>
      <table className="defs">
        <thead>
          <tr>
            <th>Source</th>
            <th>Status</th>
            <th>Records</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {report.coverage.map((c) => (
            <tr key={c.source}>
              <td>{c.source}</td>
              <td>
                {c.status}
                {c.exhaustive ? "" : " (search-based)"}
              </td>
              <td>{c.recordsRetrieved.toLocaleString()}</td>
              <td>
                {c.retentionGapDetected && <strong>Older items may have been removed by retention policies. </strong>}
                {c.notes.join(" ")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2 className="section">How every number was counted</h2>
      <table className="defs">
        <thead>
          <tr>
            <th>Metric</th>
            <th>Value</th>
            <th>Definition</th>
          </tr>
        </thead>
        <tbody>
          {report.metrics.map((m) => (
            <tr key={m.id}>
              <td>{m.label}</td>
              <td>
                {m.completeness === "lower-bound" || m.completeness === "partial" ? "at least " : ""}
                {m.valueLabel ?? m.value.toLocaleString()} {m.valueLabel ? "" : m.unit === "count" ? "" : m.unit}
              </td>
              <td>{m.definition}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2 className="section">From raw records to highlights</h2>
      <p>
        {report.funnel.rawRecords.toLocaleString()} records → {report.funnel.candidateEvents} candidate moments → {report.funnel.significantCandidates} significant →{" "}
        {report.funnel.highlights} highlights.
      </p>
    </>
  );
}

function Versions({ report }: { report: WrappedReport }) {
  const [versions, setVersions] = useState<WrappedReport[]>([]);
  const [baseVersion, setBaseVersion] = useState<number>();
  useEffect(() => {
    loadVersions(report.reportId).then((v) => {
      setVersions(v);
      setBaseVersion(v[0]?.version);
    });
  }, [report.reportId, report.version]);
  const base = versions.find((v) => v.version === baseVersion);
  if (!versions.length) return <p className="lede">This is the first version. Correct it and the changes will show here.</p>;
  const before = new Map(base?.events.map((e) => [e.id, e]));
  const changed = report.events.filter((e) => {
    const b = before.get(e.id);
    return !b || b.title !== e.title || b.confidence !== e.confidence || b.reviewState !== e.reviewState || b.provenance !== e.provenance;
  });
  return (
    <>
      <div className="actions" style={{ marginTop: 0 }}>
        <label>
          Compare the current version with{" "}
          <select value={baseVersion} onChange={(e) => setBaseVersion(Number(e.target.value))}>
            {versions.map((v) => (
              <option key={v.version} value={v.version}>
                Version {v.version} ({v.providersApplied.join(", ")})
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid-2" style={{ marginTop: 16 }}>
        <div className="item">
          <h3>Version {base?.version}</h3>
          <p>
            {base?.achievements.length} highlights · {base?.slides.length} scenes · providers: {base?.providersApplied.join(", ")}
          </p>
        </div>
        <div className="item">
          <h3>Current (version {report.version})</h3>
          <p>
            {report.achievements.length} highlights · {report.slides.length} scenes · providers: {report.providersApplied.join(", ")}
          </p>
        </div>
      </div>
      <h2 className="section">What changed</h2>
      <ul className="list">
        {changed.map((e) => {
          const b = before.get(e.id);
          return (
            <li key={e.id} className={`item ${b ? "diff-change" : "diff-add"}`}>
              <h3>{e.title}</h3>
              <p>
                {b ? (
                  <>
                    {b.title !== e.title && <>Title was “{b.title}”. </>}
                    {b.confidence !== e.confidence && <>Confidence {b.confidence} → {e.confidence}. </>}
                    {b.reviewState !== e.reviewState && <>Your review: {e.reviewState}. </>}
                    {b.provenance !== e.provenance && <>Now from {PROVENANCE_BADGE[e.provenance]?.[1] ?? e.provenance}. </>}
                  </>
                ) : (
                  <>New moment from {PROVENANCE_BADGE[e.provenance]?.[1] ?? e.provenance}.</>
                )}
              </p>
            </li>
          );
        })}
        {changed.length === 0 && <li className="item">No differences in moments.</li>}
      </ul>
    </>
  );
}

function Privacy({ report, source }: { report: WrappedReport; source: "demo" | "graph" }) {
  const [confirm, setConfirm] = useState(false);
  const [status, setStatus] = useState<string>();
  return (
    <>
      <p className="lede">
        This Wrapped is stored only in this browser{source === "graph" ? " and, if you chose it, in your OneDrive under /WorkWrapped" : ""}. Raw emails, chats and
        events are discarded after analysis; only the structured summary and short evidence previews are kept.
      </p>
      <div className="item">
        <h3>Delete this Wrapped</h3>
        <p>Removes every version from this browser{source === "graph" ? " and the OneDrive copy" : ""}. This can't be undone.</p>
        {!confirm ? (
          <div className="row">
            <button className="btn btn-danger" onClick={() => setConfirm(true)}>
              Delete my Wrapped
            </button>
          </div>
        ) : (
          <div className="row">
            <button
              className="btn btn-danger"
              onClick={async () => {
                await deleteReportLocally(report.reportId);
                if (source === "graph") {
                  try {
                    // Sign-in and the Graph client load only for reports that have a OneDrive copy.
                    const [{ OneDriveLedgerStore }, { browserTokenProvider }] = await Promise.all([import("@workwrapped/graph"), import("../lib/auth")]);
                    await new OneDriveLedgerStore({ tokenProvider: browserTokenProvider }).delete(report.reportId);
                  } catch {
                    setStatus("Deleted from this browser. The OneDrive copy couldn't be reached — delete /WorkWrapped in OneDrive to finish.");
                    return;
                  }
                }
                go("");
              }}
            >
              Yes, delete permanently
            </button>
            <button className="btn btn-quiet" onClick={() => setConfirm(false)}>
              Keep it
            </button>
          </div>
        )}
        {status && <p role="status">{status}</p>}
      </div>
    </>
  );
}

