import { useEffect, useState } from "react";
import type { WrappedReport } from "@workwrapped/schema";
import { buildShareBundle, renderPortableHtml } from "@workwrapped/export";
import { PageHead } from "../components/Brand";
import { isOutdated, loadReport, saveReport } from "../lib/store";
import { config, signInAvailable } from "../lib/config";

/**
 * Links issued by the MCP server inside Copilot carry a signed, expiring token. We verify it
 * against the server with the user's own API token, then use its pre-selected scenes. The report
 * itself comes from this browser or, failing that, the user's OneDrive copy.
 */
async function verifyToken(token: string): Promise<string[] | null | undefined> {
  if (!config.mcpOrigin || !config.apiScope) return undefined;
  // Sign-in (MSAL) loads only when there's a signed link to verify.
  const { browserTokenProvider, currentAccount } = await import("../lib/auth");
  if (!(await currentAccount())) return undefined;
  const bearer = await browserTokenProvider.getToken([config.apiScope]);
  const res = await fetch(`${config.mcpOrigin}/api/export/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
    body: JSON.stringify({ token }),
  });
  if (res.status === 410) throw new Error("This export link has expired. Ask WorkWrapped for a new one.");
  if (!res.ok) throw new Error("This export link isn't valid for your account.");
  const body = (await res.json()) as { slideIds: string[] | null };
  return body.slideIds;
}

async function loadAnywhere(reportId: string): Promise<WrappedReport | undefined> {
  const local = await loadReport(reportId);
  // An outdated local copy can't be exported; the OneDrive copy below may still be current.
  if (local && !isOutdated(local)) return local;
  if (!signInAvailable()) return undefined;
  const [{ browserTokenProvider, currentAccount }, { OneDriveLedgerStore }] = await Promise.all([import("../lib/auth"), import("@workwrapped/graph")]);
  if (!(await currentAccount())) return undefined;
  const remote = await new OneDriveLedgerStore({ tokenProvider: browserTokenProvider }).load(reportId);
  if (remote) await saveReport(remote, "graph", false);
  return remote ?? undefined;
}

/** Share/export: the user picks exactly which scenes leave their device. */
export function ExportPage({ reportId, token }: { reportId: string; token?: string }) {
  const [report, setReport] = useState<WrappedReport>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string>();
  useEffect(() => {
    (async () => {
      const verified = token ? await verifyToken(token) : undefined;
      const r = await loadAnywhere(reportId);
      if (!r) return setError("This Wrapped isn't stored in this browser. Sign in on the device you generated it on, or keep a copy in OneDrive.");
      setReport(r);
      const preset = sessionStorage.getItem(`ww:export:${reportId}`);
      const ids: string[] = verified ?? (preset ? JSON.parse(preset) : r.slides.filter((s) => s.shareable && ["intro", "top-projects", "summary"].includes(s.scene)).map((s) => s.id));
      setSelected(new Set(ids));
    })().catch((e: Error) => setError(e.message));
  }, [reportId, token]);

  async function exportHtml() {
    if (!report) return;
    try {
      const bundle = buildShareBundle(report, [...selected]);
      const template = (await import("@workwrapped/export/dist/portable-template.html?raw")).default as string;
      const html = renderPortableHtml(bundle, template);
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `WorkWrapped-${report.period.label}-${report.user.firstName}.html` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="page">
      <PageHead />
      <main className="page-body">
        <h1 className="title">Share your highlights</h1>
        <p className="lede">
          Choose the scenes to include. The export is a single private HTML file you can keep or send yourself — it contains only these scenes, with no evidence
          previews, links or email addresses.
        </p>
        {error && <p className="callout error">{error}</p>}
        {report && (
          <>
            <div className="source-list">
              {report.slides
                .filter((s) => s.shareable && s.scene !== "share")
                .map((s) => (
                  <label className="source" key={s.id}>
                    <strong>{s.headline}</strong>
                    <small>{s.scene.replace(/-/g, " ")}</small>
                    <span className="switch">
                      <input
                        type="checkbox"
                        role="switch"
                        checked={selected.has(s.id)}
                        onChange={() => {
                          const next = new Set(selected);
                          if (next.has(s.id)) next.delete(s.id);
                          else next.add(s.id);
                          setSelected(next);
                        }}
                      />
                      <span className="track" />
                    </span>
                  </label>
                ))}
            </div>
            <div className="actions">
              <button className="btn btn-primary" disabled={selected.size === 0} onClick={exportHtml}>
                Download {selected.size} {selected.size === 1 ? "scene" : "scenes"} as HTML
              </button>
              <a className="btn btn-quiet" href={`#/report/${reportId}`}>
                Back to my Wrapped
              </a>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
