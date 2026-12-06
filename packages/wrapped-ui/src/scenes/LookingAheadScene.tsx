import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { EASE_SNAP } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** A road running to the horizon; each suggestion rises up out of the distance. */
export function LookingAheadScene({ slide, anim }: SceneProps<"looking-ahead">) {
  const suggestions = slide.data.suggestions.slice(0, 4);
  return (
    <div className="ww-ahead">
      <svg className="ww-ahead__road" viewBox="0 0 400 300" preserveAspectRatio="none" aria-hidden="true">
        {Array.from({ length: 9 }, (_, i) => {
          const x = -200 + i * 100;
          return <motion.line key={i} x1={200} y1={0} x2={x} y2={300} className="ww-ahead__ray" {...enter(anim, 0.2 + Math.abs(i - 4) * 0.08, { opacity: 0 })} />;
        })}
        {Array.from({ length: 6 }, (_, i) => {
          const y = 300 * Math.pow((i + 1) / 6, 2.2);
          return <line key={`h${i}`} x1={0} x2={400} y1={y} y2={y} className="ww-ahead__rung" style={{ animationDelay: `${-i * 0.6}s` }} />;
        })}
      </svg>
      <div className="ww-ahead__content">
        <Kicker>{slide.kicker}</Kicker>
        <Kinetic as="h2" className="ww-ahead__headline" text={slide.headline} anim={anim} delay={0.15} />
        <ul className="ww-ahead__list">
          {suggestions.map((s, i) => (
            <motion.li
              key={i}
              className="ww-ahead__item"
              initial={anim ? { opacity: 0, y: 60, scale: 0.7 } : false}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ delay: 0.9 + i * 0.5, duration: 0.9, ease: EASE_SNAP }}
            >
              <span className="ww-ahead__marker" aria-hidden="true" />
              <span>{s}</span>
            </motion.li>
          ))}
        </ul>
        <motion.p className="ww-ahead__note" {...enter(anim, 0.9 + suggestions.length * 0.5, { opacity: 0 })}>
          Ideas to reflect on, not targets. Only you can see these.
        </motion.p>
      </div>
    </div>
  );
}
