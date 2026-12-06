import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Evidence, WrappedSlide, type PaletteId, type ProcessingMode } from "@workwrapped/schema";
import { PALETTES, SceneRenderer, WrappedPlayer, sampleEvidence, sampleSlides } from "../src/index";

const params = new URLSearchParams(location.search);

/**
 * ?real=analytics (or ?real=1) loads real planner output from out/demo/ at the repo root:
 * slides.<name>.json and, for evidence, report.<name>.json. Missing files fall back to the fixture.
 */
const realSlides = import.meta.glob<unknown>("../../../out/demo/slides.*.json", { eager: true, import: "default" });
const realReports = import.meta.glob<unknown>("../../../out/demo/report.*.json", { eager: true, import: "default" });
const realName = params.get("real") === "1" ? "analytics" : params.get("real");
let baseSlides: WrappedSlide[] = sampleSlides;
let baseEvidence: Evidence[] = sampleEvidence;
let loadNote = "";
if (realName) {
  const raw = realSlides[`../../../out/demo/slides.${realName}.json`];
  const parsed = raw ? WrappedSlide.array().safeParse(Array.isArray(raw) ? raw : (raw as { slides?: unknown }).slides) : undefined;
  if (parsed?.success) {
    baseSlides = parsed.data;
    const report = realReports[`../../../out/demo/report.${realName}.json`] as { evidence?: unknown } | undefined;
    const ev = report ? Evidence.array().safeParse(report.evidence) : undefined;
    baseEvidence = ev?.success ? ev.data : [];
    loadNote = `Loaded ${baseSlides.length} real slides (${realName})`;
  } else {
    loadNote = raw ? `slides.${realName}.json failed validation: ${parsed?.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` : `out/demo/slides.${realName}.json not found; showing the fixture`;
  }
  console.info(`[harness] ${loadNote}`);
}

const paletteOverride = params.get("palette") as PaletteId | null;
const slides: WrappedSlide[] = paletteOverride && paletteOverride in PALETTES ? baseSlides.map((s) => ({ ...s, palette: paletteOverride })) : baseSlides;
const evidence = baseEvidence;
const sceneParam = params.get("scene");
const sceneIndex = sceneParam ? slides.findIndex((s) => s.scene === sceneParam) : -1;
const initialIndex = sceneIndex >= 0 ? sceneIndex : Number(params.get("slide") ?? 0);
const autoplay = params.get("autoplay") !== "0";
const reduced = params.has("reduced") ? params.get("reduced") === "1" : undefined;
const embedded = params.get("embedded") === "1";
const mode = (params.get("mode") as ProcessingMode | null) ?? "standard";

function Log({ text }: { text: string }) {
  return <div className="harness-log">{text}</div>;
}

function Harness() {
  const [log, setLog] = useState(loadNote);
  const [open, setOpen] = useState(true);
  const say = (s: string) => {
    setLog(s);
    console.info(`[harness] ${s}`);
  };

  if (params.get("gallery") === "1") {
    return (
      <div className="harness-gallery">
        {slides.map((s) => (
          <div key={s.id} className="harness-gallery__cell">
            <SceneRenderer slide={s} active={false} reducedMotion={reduced} />
          </div>
        ))}
      </div>
    );
  }

  if (!open) {
    return (
      <div className="harness-embed">
        <button type="button" onClick={() => setOpen(true)} style={{ padding: "12px 20px", fontSize: 16 }}>
          Reopen your WorkWrapped
        </button>
      </div>
    );
  }

  const player = (
    <WrappedPlayer
      slides={slides}
      evidence={evidence}
      mode={mode}
      initialIndex={Number.isFinite(initialIndex) ? initialIndex : 0}
      autoAdvance={autoplay}
      reducedMotion={reduced}
      embedded={embedded}
      onExport={(ids) => say(`onExport(${JSON.stringify(ids)})`)}
      onChooseDefiningAchievement={(id) => say(`onChooseDefiningAchievement(${id})`)}
      onOpenEvidence={(ids) => say(`onOpenEvidence(${JSON.stringify(ids)})`)}
      onOpenLink={(url) => say(`onOpenLink(${url})`)}
      onClose={() => {
        say("onClose()");
        setOpen(false);
      }}
      onSlideChange={(i, s) => {
        document.title = `${i + 1}. ${s.scene} | WorkWrapped harness`;
      }}
    />
  );

  return (
    <>
      {embedded ? (
        <div className="harness-embed">
          <div className="harness-embed__frame">{player}</div>
        </div>
      ) : (
        player
      )}
      {params.get("log") !== "0" && <Log text={log} />}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
