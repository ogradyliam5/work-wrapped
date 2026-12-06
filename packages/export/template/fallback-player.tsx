/**
 * Build-time stand-in for @workwrapped/wrapped-ui, used only when that package's source is
 * not present yet (parallel development). It renders each slide's text so the template and
 * its data flow can be built and tested; the real build always prefers WrappedPlayer.
 */
import { useState } from "react";
import type { WrappedSlide } from "@workwrapped/schema";

export interface WrappedPlayerProps {
  slides: WrappedSlide[];
  initialIndex?: number;
  autoAdvance?: boolean;
  reducedMotion?: boolean;
  embedded?: boolean;
  [key: string]: unknown;
}

export function WrappedPlayer({ slides, initialIndex = 0 }: WrappedPlayerProps) {
  const [i, setI] = useState(Math.min(Math.max(initialIndex, 0), Math.max(slides.length - 1, 0)));
  const slide = slides[i];
  if (!slide) return null;
  return (
    <section style={{ display: "grid", placeItems: "center", height: "100%", padding: 24, boxSizing: "border-box" }} aria-roledescription="slide">
      <div style={{ maxWidth: 560, textAlign: "center" }}>
        {slide.kicker ? <p style={{ opacity: 0.7, margin: "0 0 8px" }}>{slide.kicker}</p> : null}
        <h1 style={{ fontSize: 32, margin: "0 0 16px" }}>{slide.headline}</h1>
        {slide.footnote ? <p style={{ opacity: 0.6, fontSize: 12 }}>{slide.footnote}</p> : null}
        <nav style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 24 }}>
          <button type="button" onClick={() => setI(Math.max(0, i - 1))} disabled={i === 0}>
            Previous
          </button>
          <span aria-live="polite">
            {i + 1} / {slides.length}
          </span>
          <button type="button" onClick={() => setI(Math.min(slides.length - 1, i + 1))} disabled={i === slides.length - 1}>
            Next
          </button>
        </nav>
      </div>
    </section>
  );
}

export const sampleSlides: WrappedSlide[] = [];
