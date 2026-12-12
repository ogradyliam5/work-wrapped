import { useEffect, useMemo, useState } from "react";
import type { WrappedReport } from "@workwrapped/schema";
import {
  buildShareBundle,
  buildShareCaption,
  captionFor,
  renderPortableHtml,
  renderShareCardSvg,
  shareTargetUrl,
  type ShareTarget,
} from "@workwrapped/export";
import { PageHead } from "../components/Brand";
import { isOutdated, loadReport, saveReport } from "../lib/store";
import { config, signInAvailable } from "../lib/config";

/**
 * Links issued by the MCP server inside Copilot carry a signed, expiring token. We verify it
 * against the server with the user's own API token, then use its pre-selected scenes. The report
 * itself comes from this browser or, failing that, the user's OneDrive copy.
 */
async function verifyToken(
  token: string,
): Promise<string[] | null | undefined> {
  if (!config.mcpOrigin || !config.apiScope) return undefined;
  // Sign-in (MSAL) loads only when there's a signed link to verify.
  const { browserTokenProvider, currentAccount } = await import("../lib/auth");
  if (!(await currentAccount())) return undefined;
  const bearer = await browserTokenProvider.getToken([config.apiScope]);
  const res = await fetch(`${config.mcpOrigin}/api/export/verify`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ token }),
  });
  if (res.status === 410)
    throw new Error(
      "This export link has expired. Ask WorkWrapped for a new one.",
    );
  if (!res.ok)
    throw new Error("This export link isn't valid for your account.");
  const body = (await res.json()) as { slideIds: string[] | null };
  return body.slideIds;
}

async function loadAnywhere(
  reportId: string,
): Promise<WrappedReport | undefined> {
  const local = await loadReport(reportId);
  // An outdated local copy can't be exported; the OneDrive copy below may still be current.
  if (local && !isOutdated(local)) return local;
  if (!signInAvailable()) return undefined;
  const [{ browserTokenProvider, currentAccount }, { OneDriveLedgerStore }] =
    await Promise.all([import("../lib/auth"), import("@workwrapped/graph")]);
  if (!(await currentAccount())) return undefined;
  const remote = await new OneDriveLedgerStore({
    tokenProvider: browserTokenProvider,
  }).load(reportId);
  if (remote) await saveReport(remote, "graph", false);
  return remote ?? undefined;
}

/** Draw the picture in the browser: SVG → canvas → PNG. Nothing is uploaded. */
async function svgToPng(svg: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () =>
        reject(new Error("The picture couldn't be drawn in this browser."));
      img.src = url;
    });
    const canvas = Object.assign(document.createElement("canvas"), {
      width: 1080,
      height: 1080,
    });
    canvas.getContext("2d")!.drawImage(img, 0, 0, 1080, 1080);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) =>
          b
            ? resolve(b)
            : reject(
                new Error("The picture couldn't be drawn in this browser."),
              ),
        "image/png",
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

const TARGET_LABELS: Record<ShareTarget, string> = {
  teams: "Teams channel or chat",
  "viva-engage": "Viva Engage",
  linkedin: "LinkedIn",
};

/** Share/export: the user picks exactly which scenes leave their device. */
export function ExportPage({
  reportId,
  token,
}: {
  reportId: string;
  token?: string;
}) {
  const [report, setReport] = useState<WrappedReport>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string>();
  const [caption, setCaption] = useState<string>();
  const [hint, setHint] = useState<string>();
  // The caption and picture follow the chosen scenes until the person edits the caption.
  const bundle = useMemo(
    () =>
      report && selected.size > 0
        ? buildShareBundle(report, [...selected])
        : undefined,
    [report, selected],
  );
  const cardSvg = useMemo(
    () => (bundle ? renderShareCardSvg(bundle) : undefined),
    [bundle],
  );
  const text = caption ?? (bundle ? buildShareCaption(bundle) : "");
  const pictureName = report
    ? `WorkWrapped-${report.period.label}-${report.user.firstName}.png`
    : "WorkWrapped.png";

  async function downloadPicture() {
    if (!cardSvg) return;
    try {
      const url = URL.createObjectURL(await svgToPng(cardSvg));
      Object.assign(document.createElement("a"), {
        href: url,
        download: pictureName,
      }).click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setHint("Picture downloaded.");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  /** Copy whatever the target can't be handed in its address, then open it. WorkWrapped posts nothing itself. */
  async function postTo(target: ShareTarget) {
    if (!cardSvg) return;
    const post = { caption: text, appUrl: window.location.origin };
    // Open first, inside the click, so the browser doesn't block the new tab.
    window.open(shareTargetUrl(target, post), "_blank", "noopener");
    try {
      if (target === "viva-engage") {
        await navigator.clipboard.writeText(captionFor(target, post));
        setHint(
          "Caption copied. Paste it into a new Viva Engage post, then add the picture with Download picture.",
        );
      } else {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": svgToPng(cardSvg) }),
        ]);
        setHint(
          `Picture copied. Paste it into the ${target === "teams" ? "Teams message" : "LinkedIn post"} that just opened, then choose who sees it.`,
        );
      }
    } catch {
      setHint(
        "This browser wouldn't copy for you. Use Copy caption and Download picture, then paste them in.",
      );
    }
  }

  async function nativeShare() {
    if (!cardSvg) return;
    try {
      const file = new File([await svgToPng(cardSvg)], pictureName, {
        type: "image/png",
      });
      await navigator.share({ text, files: [file] });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    }
  }
  const canNativeShare =
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function";

  useEffect(() => {
    (async () => {
      const verified = token ? await verifyToken(token) : undefined;
      const r = await loadAnywhere(reportId);
      if (!r)
        return setError(
          "This Wrapped isn't stored in this browser. Sign in on the device you generated it on, or keep a copy in OneDrive.",
        );
      setReport(r);
      const preset = sessionStorage.getItem(`ww:export:${reportId}`);
      const ids: string[] =
        verified ??
        (preset
          ? JSON.parse(preset)
          : r.slides
              .filter(
                (s) =>
                  s.shareable &&
                  ["intro", "top-projects", "summary"].includes(s.scene),
              )
              .map((s) => s.id));
      setSelected(new Set(ids));
    })().catch((e: Error) => setError(e.message));
  }, [reportId, token]);

  async function exportHtml() {
    if (!report) return;
    try {
      const bundle = buildShareBundle(report, [...selected]);
      const template = (
        await import("@workwrapped/export/dist/portable-template.html?raw")
      ).default as string;
      const html = renderPortableHtml(bundle, template);
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      const a = Object.assign(document.createElement("a"), {
        href: url,
        download: `WorkWrapped-${report.period.label}-${report.user.firstName}.html`,
      });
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
          Choose the scenes to include, then post a picture and caption or
          download them as a single private HTML file. Either way it contains
          only these scenes, with no evidence previews, links or email
          addresses.
        </p>
        {error && <p className="callout error">{error}</p>}
        {report && (
          <>
            {cardSvg && (
              <section
                className="post-share"
                aria-labelledby="post-share-title"
              >
                <h2 id="post-share-title">Post them</h2>
                <p className="lede">
                  WorkWrapped never posts for you and needs no extra permission.
                  Each button opens the app with your caption or picture ready;
                  you choose who sees it and press send there.
                </p>
                <div className="post-share-grid">
                  <img
                    className="post-share-card"
                    alt="Preview of the picture: your name, the period and the highlights you chose"
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(cardSvg)}`}
                  />
                  <div>
                    <label className="post-share-caption">
                      <span>Caption (edit it freely)</span>
                      <textarea
                        rows={8}
                        value={text}
                        onChange={(e) => setCaption(e.target.value)}
                      />
                    </label>
                    <div className="actions">
                      {(["teams", "viva-engage", "linkedin"] as const).map(
                        (target) => (
                          <button
                            className="btn btn-primary"
                            key={target}
                            onClick={() => postTo(target)}
                          >
                            {TARGET_LABELS[target]}
                          </button>
                        ),
                      )}
                    </div>
                    <div className="actions">
                      <button
                        className="btn btn-quiet"
                        onClick={() =>
                          navigator.clipboard.writeText(text).then(
                            () => setHint("Caption copied."),
                            () =>
                              setHint(
                                "This browser wouldn't copy. Select the caption and copy it yourself.",
                              ),
                          )
                        }
                      >
                        Copy caption
                      </button>
                      <button
                        className="btn btn-quiet"
                        onClick={downloadPicture}
                      >
                        Download picture
                      </button>
                      {canNativeShare && (
                        <button className="btn btn-quiet" onClick={nativeShare}>
                          Share another way…
                        </button>
                      )}
                    </div>
                    <p className="post-share-hint" role="status">
                      {hint}
                    </p>
                    <p className="post-share-note">
                      LinkedIn is public. Check the caption and picture don't
                      name a project, client or colleague you shouldn't.
                    </p>
                  </div>
                </div>
              </section>
            )}
            <h2 className="post-share-scenes">Scenes included</h2>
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
              <button
                className="btn btn-primary"
                disabled={selected.size === 0}
                onClick={exportHtml}
              >
                Download {selected.size}{" "}
                {selected.size === 1 ? "scene" : "scenes"} as HTML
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
