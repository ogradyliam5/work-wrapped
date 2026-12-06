import { memo, type CSSProperties } from "react";
import type { PaletteId } from "@workwrapped/schema";
import { hash01 } from "../lib/cx";

/**
 * Palette-specific backdrop art. Each palette has its own material, so the same scene
 * feels different in Ember (glowing embers) and Lime (geometric tiles). Everything here
 * is decorative, hidden from assistive tech, and kept away from the reading column.
 */
export const Backdrop = memo(function Backdrop({ palette, seed }: { palette: PaletteId; seed: string }) {
  return (
    <div className={`ww-bd ww-bd--${palette}`} aria-hidden="true" data-ww-deco="">
      {render(palette, seed)}
    </div>
  );
});

function render(palette: PaletteId, seed: string) {
  switch (palette) {
    case "ember":
      return (
        <>
          <div className="ww-bd__glow" />
          {Array.from({ length: 16 }, (_, i) => (
            <span
              key={i}
              className="ww-bd__spark"
              style={
                {
                  left: `${4 + hash01(seed, i) * 92}%`,
                  "--s": `${2 + hash01(seed, i + 40) * 4}px`,
                  animationDelay: `${-hash01(seed, i + 80) * 9}s`,
                  animationDuration: `${7 + hash01(seed, i + 120) * 6}s`,
                } as CSSProperties
              }
            />
          ))}
        </>
      );
    case "voltage":
      return (
        <>
          <div className="ww-bd__sheen" />
          <div className="ww-bd__streak" style={{ top: "18%", animationDelay: "-1.2s" }} />
          <div className="ww-bd__streak" style={{ top: "56%", animationDelay: "-4.4s" }} />
          <div className="ww-bd__streak ww-bd__streak--thin" style={{ top: "78%", animationDelay: "-2.6s" }} />
          <svg className="ww-bd__bolt" viewBox="0 0 100 100" preserveAspectRatio="none">
            <defs>
              <pattern id={`ww-volt-${seed}`} width="8" height="8" patternUnits="userSpaceOnUse">
                <path d="M0 8L8 0" stroke="currentColor" strokeWidth="0.6" />
              </pattern>
            </defs>
            <rect width="100" height="100" fill={`url(#ww-volt-${seed})`} />
          </svg>
        </>
      );
    case "lime":
      return <LimeTiles seed={seed} />;
    case "mono":
      return (
        <>
          <svg className="ww-bd__halftone" viewBox="0 0 200 200" preserveAspectRatio="xMaxYMax slice">
            {Array.from({ length: 20 * 20 }, (_, i) => {
              const x = i % 20;
              const y = Math.floor(i / 20);
              const t = Math.max(0, (x + y - 18) / 20);
              if (t <= 0) return null;
              return <circle key={i} cx={x * 10 + 5} cy={y * 10 + 5} r={Math.min(4.6, t * 5.2)} />;
            })}
          </svg>
          <div className="ww-bd__rule" />
        </>
      );
    case "coral":
      return (
        <>
          <div className="ww-bd__arch" />
          <div className="ww-bd__pill" />
          <div className="ww-bd__ring" />
          <div className="ww-bd__dot" />
          <svg className="ww-bd__squiggle" viewBox="0 0 120 30">
            <path d="M2 15c10-14 18-14 28 0s18 14 28 0 18-14 28 0 18 14 28 0" />
          </svg>
        </>
      );
    case "aurora":
      return (
        <>
          <div className="ww-bd__band ww-bd__band--a" />
          <div className="ww-bd__band ww-bd__band--b" />
          <div className="ww-bd__band ww-bd__band--c" />
          {Array.from({ length: 22 }, (_, i) => (
            <span key={i} className="ww-bd__star" style={{ left: `${hash01(seed, i) * 100}%`, top: `${hash01(seed, i + 50) * 60}%`, animationDelay: `${-hash01(seed, i + 9) * 4}s` }} />
          ))}
        </>
      );
    case "sunrise":
      return (
        <>
          <div className="ww-bd__sun">
            <span className="ww-bd__halo" />
            <span className="ww-bd__halo" style={{ animationDelay: "-2.6s" }} />
            <span className="ww-bd__halo" style={{ animationDelay: "-5.2s" }} />
          </div>
          <div className="ww-bd__horizon" />
        </>
      );
    case "midnight":
      return (
        <>
          {Array.from({ length: 46 }, (_, i) => (
            <span
              key={i}
              className="ww-bd__star"
              style={{
                left: `${hash01(seed, i) * 100}%`,
                top: `${hash01(seed, i + 70) * 100}%`,
                animationDelay: `${-hash01(seed, i + 3) * 5}s`,
                opacity: 0.35 + hash01(seed, i + 11) * 0.6,
              }}
            />
          ))}
          <div className="ww-bd__planet" />
        </>
      );
    default:
      return null;
  }
}

const SHAPES = ["circle", "half", "tri", "square", "quarter", "ring"] as const;

function LimeTiles({ seed }: { seed: string }) {
  const tiles = [];
  const cols = 9;
  // A band of geometric tiles along the base, clear of the reading column.
  for (const band of ["bottom"] as const) {
    for (let i = 0; i < cols; i++) {
      const k = i + 20;
      const shape = SHAPES[Math.floor(hash01(seed, k) * SHAPES.length)] ?? "circle";
      const tone = Math.floor(hash01(seed, k + 7) * 3);
      const rot = Math.floor(hash01(seed, k + 13) * 4) * 90;
      tiles.push(
        <span
          key={`${band}-${i}`}
          className={`ww-bd__tile ww-bd__tile--${shape} ww-bd__tile--t${tone}`}
          style={{ left: `${(i / cols) * 100}%`, [band]: 0, rotate: `${rot}deg`, animationDelay: `${0.4 + i * 0.12}s` } as CSSProperties}
        />,
      );
    }
  }
  return <div className="ww-bd__tiles">{tiles}</div>;
}
