/**
 * Build-time stand-in for @workwrapped/wrapped-ui, used only when that package's source is
 * not present (parallel development). It shows each scene's text with basic navigation so
 * the MCP App bridge can be built and exercised; real builds always use WrappedPlayer.
 */
import { useEffect, useState } from "react";
import type { Evidence, WrappedSlide } from "@workwrapped/schema";

export interface WrappedPlayerProps {
  slides: WrappedSlide[];
  evidence?: Evidence[];
  mode?: string;
  initialIndex?: number;
  embedded?: boolean;
  autoAdvance?: boolean;
  reducedMotion?: boolean;
  onExport?: (slideIds: string[]) => void;
  onChooseDefiningAchievement?: (eventId: string) => void;
  onOpenEvidence?: (evidenceIds: string[]) => void;
  onOpenLink?: (url: string) => void;
  onClose?: () => void;
  onSlideChange?: (index: number, slide: WrappedSlide) => void;
}

export function WrappedPlayer(props: WrappedPlayerProps) {
  const { slides } = props;
  const [i, setI] = useState(Math.min(Math.max(props.initialIndex ?? 0, 0), Math.max(slides.length - 1, 0)));
  const slide = slides[i];
  useEffect(() => {
    if (slide) props.onSlideChange?.(i, slide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, slide]);
  if (!slide) return null;
  const btn = { font: "inherit", padding: "4px 12px", borderRadius: 8, border: "1px solid #ffffff55", background: "transparent", color: "#fff", cursor: "pointer" } as const;
  return (
    <section style={{ display: "grid", placeItems: "center", height: "100%", padding: 24, color: "#fff", textAlign: "center" }} aria-roledescription="slide">
      <div style={{ maxWidth: 520 }}>
        {slide.kicker ? <p style={{ opacity: 0.7, margin: "0 0 8px" }}>{slide.kicker}</p> : null}
        <h1 style={{ fontSize: 28, margin: "0 0 12px" }}>{slide.headline}</h1>
        {slide.footnote ? <p style={{ opacity: 0.6, fontSize: 12 }}>{slide.footnote}</p> : null}
        <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap", marginTop: 16 }}>
          <button type="button" style={btn} onClick={() => setI(Math.max(0, i - 1))} disabled={i === 0}>
            Previous
          </button>
          <span aria-live="polite" style={{ alignSelf: "center" }}>
            {i + 1} / {slides.length}
          </span>
          <button type="button" style={btn} onClick={() => setI(Math.min(slides.length - 1, i + 1))} disabled={i === slides.length - 1}>
            Next
          </button>
          {slide.evidenceIds.length && props.onOpenEvidence ? (
            <button type="button" style={btn} onClick={() => props.onOpenEvidence?.(slide.evidenceIds)}>
              How we know
            </button>
          ) : null}
          {slide.scene === "defining-achievement" && props.onChooseDefiningAchievement
            ? slide.data.alternatives.map((a) => (
                <button key={a.eventId} type="button" style={btn} onClick={() => props.onChooseDefiningAchievement?.(a.eventId)}>
                  Choose “{a.title}”
                </button>
              ))
            : null}
          {slide.scene === "share" && props.onExport ? (
            <button type="button" style={btn} onClick={() => props.onExport?.(slide.data.options.filter((o) => o.defaultSelected).map((o) => o.slideId))}>
              Export selected
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export const sampleSlides: WrappedSlide[] = [];
