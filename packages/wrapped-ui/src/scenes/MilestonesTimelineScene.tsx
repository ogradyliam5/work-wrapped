import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { shortDate, shortMonth, yearFraction } from "../lib/format";
import { EASE_IN_OUT } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

const KIND_LABEL: Record<string, string> = {
  milestone: "Milestone",
  achievement: "Achievement",
  "project-start": "Project start",
  "project-peak": "Project peak",
  "new-collaborator": "New collaborator",
  recognition: "Recognition",
  growth: "Growth",
};

/** Spread labels so they never collide, while dots stay on their true dates. */
export function spreadPositions(ideal: number[], gap: number, min = 0, max = 100): number[] {
  const out = [...ideal];
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i]!, i > 0 ? out[i - 1]! + gap : min);
  for (let i = out.length - 1; i >= 0; i--) out[i] = Math.min(out[i]!, i < out.length - 1 ? out[i + 1]! - gap : max);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i]!, i > 0 ? out[i - 1]! + gap * 0.6 : min);
  return out;
}

const DRAW = 2.6;

/** January to December drawn as a single line down the screen; moments light up as it passes. */
export function MilestonesTimelineScene({ slide, anim }: SceneProps<"milestones-timeline">) {
  const entries = [...slide.data.entries].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 14);
  const ideal = entries.map((e) => yearFraction(e.date) * 100);
  const gap = Math.min(100 / Math.max(1, entries.length), 7.6);
  const placed = spreadPositions(ideal, gap, 0, 100 - gap * 0.4);
  return (
    <div className="ww-tl">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-tl__headline" text={slide.headline} anim={anim} delay={0.1} />
      <div className="ww-tl__body">
        <div className="ww-tl__months" aria-hidden="true">
          {Array.from({ length: 12 }, (_, m) => (
            <motion.span key={m} style={{ top: `${(m / 12) * 100}%` }} {...enter(anim, 0.4 + (m / 12) * DRAW, { opacity: 0 }, 0.3)}>
              {shortMonth(m)}
            </motion.span>
          ))}
        </div>
        <motion.span className="ww-tl__spine" aria-hidden="true" style={{ transformOrigin: "top" }} initial={anim ? { scaleY: 0 } : false} animate={{ scaleY: 1 }} transition={{ delay: 0.4, duration: DRAW, ease: EASE_IN_OUT }} />
        <svg className="ww-tl__links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {entries.map((e, i) => (
            <motion.path key={`${e.date}-${i}`} d={`M0 ${ideal[i]!.toFixed(2)} C40 ${ideal[i]!.toFixed(2)} 60 ${placed[i]!.toFixed(2)} 100 ${placed[i]!.toFixed(2)}`} className="ww-tl__link" {...enter(anim, 0.5 + (ideal[i]! / 100) * DRAW, { opacity: 0 }, 0.3)} />
          ))}
        </svg>
        <ol className="ww-tl__list">
          {entries.map((e, i) => (
            <li key={`${e.date}-${i}`} className={`ww-tl__entry ww-tl__entry--${e.kind}`}>
              <motion.span className="ww-tl__dot" style={{ top: `${ideal[i]!}%` }} aria-hidden="true" {...enter(anim, 0.4 + (ideal[i]! / 100) * DRAW, { opacity: 0, scale: 0 }, 0.4)} />
              <motion.span className="ww-tl__label" style={{ top: `${placed[i]!}%` }} {...enter(anim, 0.5 + (ideal[i]! / 100) * DRAW, { opacity: 0, x: -12 }, 0.5)}>
                <span className="ww-tl__labelin">
                  <span className="ww-tl__date">{shortDate(e.date)}</span>
                  <span className="ww-tl__text">{e.label}</span>
                  <span className="ww-sr">{`, ${KIND_LABEL[e.kind] ?? e.kind}`}</span>
                </span>
              </motion.span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
