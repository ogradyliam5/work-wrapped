import { useEffect, useState } from "react";

export function Wordmark() {
  return (
    <span className="wordmark">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#FFB020" />
        <path d="M7 10l4 13 5-9 5 9 4-13" stroke="#2A27D6" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      WorkWrapped
    </span>
  );
}

const BANDS = ["#FFB020", "#FF7A59", "#FF4F8B", "#C86BFA", "#8E7BFF", "#5AA9FF", "#3DE0F2", "#7DF2C5", "#B8F25A", "#F2E85A", "#FFD27A", "#FFFFFF"];

/**
 * The hero: the year set huge, filled with twelve monthly bands that rise once on load —
 * a year, literally made of its months.
 */
export function YearMark({ year, heights }: { year: string; heights?: number[] }) {
  const [risen, setRisen] = useState(false);
  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setRisen(true);
      return;
    }
    // Rise once the display face is in (or after a short wait), so the year's outline doesn't
    // change shape mid-rise and the font swap's relayout doesn't land on the first frames.
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const font = document.fonts?.load?.(`800 1em "Unbounded Variable"`, year) ?? Promise.resolve();
    void Promise.race([font, new Promise((r) => setTimeout(r, 900))])
      .catch(() => undefined)
      .then(() => {
        if (!cancelled) requestAnimationFrame(() => (timer = setTimeout(() => setRisen(true), 120)));
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [year]);
  const hs = heights ?? [0.55, 0.62, 0.78, 0.7, 0.86, 1, 0.74, 0.4, 0.82, 0.92, 0.88, 0.66];
  const W = 1200;
  const H = 360;
  const bw = W / 12;
  return (
    <svg className="hero-year" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`The year ${year}`}>
      <defs>
        <clipPath id="ww-year-clip">
          <text x={W / 2} y={H - 18} textAnchor="middle" fontFamily="Unbounded Variable, Segoe UI, sans-serif" fontWeight={800} fontSize={392} textLength={W - 8} lengthAdjust="spacingAndGlyphs">
            {year}
          </text>
        </clipPath>
      </defs>
      <text x={W / 2} y={H - 18} textAnchor="middle" fontFamily="Unbounded Variable, Segoe UI, sans-serif" fontWeight={800} fontSize={392} textLength={W - 8} lengthAdjust="spacingAndGlyphs" fill="rgba(255,255,255,0.10)">
        {year}
      </text>
      <g clipPath="url(#ww-year-clip)">
        {BANDS.map((c, i) => {
          const h = (hs[i] ?? 0.6) * H;
          return (
            <rect
              key={c}
              x={i * bw}
              width={bw + 1}
              y={H - h}
              height={h}
              fill={c}
              style={{
                transformBox: "fill-box",
                transformOrigin: "50% 100%",
                transform: risen ? "scaleY(1)" : "scaleY(0)",
                transition: `transform 900ms cubic-bezier(.2,.8,.2,1) ${i * 70}ms`,
              }}
            />
          );
        })}
      </g>
    </svg>
  );
}

export function PageHead({ children }: { children?: React.ReactNode }) {
  return (
    <header className="page-head">
      <a href="#/" aria-label="WorkWrapped home">
        <Wordmark />
      </a>
      <div>{children}</div>
    </header>
  );
}
