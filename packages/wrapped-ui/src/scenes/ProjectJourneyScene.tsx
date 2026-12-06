import { useMemo } from "react";
import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { streamLayers } from "../lib/paths";
import { monthIndex, shortMonth } from "../lib/format";
import { EASE_IN_OUT } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

const W = 600;
const H = 520;

/** Projects as streams that swell and thin across the year, revealed left to right like a tide coming in. */
export function ProjectJourneyScene({ slide, anim }: SceneProps<"project-journey">) {
  const { months, series } = slide.data;
  const layers = useMemo(
    () =>
      streamLayers(
        series.slice(0, 6).map((s) => ({ key: s.projectId, name: s.name, values: s.values })),
        months.length,
        W,
        H,
      ),
    [series, months.length],
  );
  const step = months.length > 1 ? W / (months.length - 1) : W;
  return (
    <div className="ww-journey">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-journey__headline" text={slide.headline} anim={anim} delay={0.1} />
      <div className="ww-journey__chart">
        <svg viewBox={`-8 0 ${W + 16} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Monthly activity by project: ${series.map((s) => s.name).join(", ")}`}>
          <defs>
            <clipPath id={`ww-tide-${slide.id}`}>
              <motion.rect x={-8} y={0} height={H} initial={anim ? { width: 0 } : false} animate={{ width: W + 16 }} transition={{ delay: 0.5, duration: 2.6, ease: EASE_IN_OUT }} />
            </clipPath>
          </defs>
          {months.map((m, i) => (
            <line key={m} x1={i * step} x2={i * step} y1={0} y2={H} className="ww-journey__grid" />
          ))}
          <g clipPath={`url(#ww-tide-${slide.id})`}>
            {layers.map((l, i) => (
              <path key={l.key} d={l.path} className={`ww-journey__stream ww-s${i % 6}`} />
            ))}
          </g>
        </svg>
        <div className="ww-journey__months" aria-hidden="true">
          {months.map((m, i) => (
            <span key={m} style={{ left: `${(i / Math.max(1, months.length - 1)) * 100}%` }}>
              {shortMonth(monthIndex(m)).slice(0, 1)}
            </span>
          ))}
        </div>
      </div>
      <ul className="ww-journey__legend">
        {layers.map((l, i) => (
          <motion.li key={l.key} {...enter(anim, 1.2 + i * 0.25, { opacity: 0, y: 10 })}>
            <span className={`ww-journey__swatch ww-s${i % 6}`} aria-hidden="true" />
            <span className="ww-journey__name">{l.name}</span>
            <span className="ww-journey__peak">peaked in {shortMonth(monthIndex(months[l.peakIndex] ?? ""))}</span>
          </motion.li>
        ))}
      </ul>
    </div>
  );
}
