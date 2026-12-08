import { useEffect, useState } from "react";
import type { WrappedReport } from "@workwrapped/schema";
import { WrappedPlayer, preloadPlayerFonts } from "@workwrapped/wrapped-ui";
import { OutdatedStory } from "../components/Outdated";
import { isOutdated, loadReport, reportSource, saveReport } from "../lib/store";
import { go } from "../router";

// This module is fetched ahead of time (while a report generates, or from the report hub), with
// the player's stylesheet; fetch its fonts then too, so the first scene opens in its own type.
void preloadPlayerFonts();

export function PlayerPage({ reportId, start, startSlideId }: { reportId: string; start: number; startSlideId?: string }) {
  const [report, setReport] = useState<WrappedReport>();
  const [missing, setMissing] = useState(false);
  const [outdated, setOutdated] = useState<"demo" | "graph">();
  useEffect(() => {
    loadReport(reportId).then(async (r) => (isOutdated(r) ? setOutdated(await reportSource(reportId)) : r ? setReport(r) : setMissing(true)));
  }, [reportId]);

  if (outdated) return <OutdatedStory source={outdated} />;

  if (missing)
    return (
      <main className="page-body">
        <h1 className="title">This Wrapped isn't on this device</h1>
        <p className="lede">Reports are stored privately in the browser that generated them, or in your OneDrive if you chose to keep a copy there.</p>
        <a className="btn btn-primary" href="#/">
          Go to WorkWrapped
        </a>
      </main>
    );
  if (!report) return <div className="player-route" aria-busy="true" />;

  return (
    <div className="player-route">
      <WrappedPlayer
        slides={report.slides}
        evidence={report.evidence}
        mode={report.mode}
        initialIndex={startSlideId ? Math.max(0, report.slides.findIndex((s) => s.id === startSlideId)) : Number.isFinite(start) ? start : 0}
        onClose={() => go(`report/${reportId}`)}
        onExport={(ids) => {
          sessionStorage.setItem(`ww:export:${reportId}`, JSON.stringify(ids));
          go(`export/${reportId}`);
        }}
        onOpenEvidence={(ids) => go(`report/${reportId}?tab=highlights&evidence=${encodeURIComponent(ids.join(","))}`)}
        onChooseDefiningAchievement={async (eventId) => {
          // The story planner (needed to re-plan after an edit) loads only when the user makes one.
          const { chooseDefiningAchievement } = await import("../lib/review");
          const next = chooseDefiningAchievement(report, eventId);
          await saveReport(next, await reportSource(reportId));
          setReport(next);
        }}
        onOpenLink={(url) => window.open(url, "_blank", "noopener,noreferrer")}
      />
    </div>
  );
}
