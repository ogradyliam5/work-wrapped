import { motion } from "motion/react";
import { megaStyle } from "../components/Counter";
import { NumberHeadline } from "../components/NumberHeadline";
import { SourceGlyph } from "../components/Icons";
import { formatNumber } from "../lib/format";
import { EASE_OUT } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

const TONES = ["ww-tone-a", "ww-tone-b", "ww-tone-c", "ww-tone-d", "ww-tone-e", "ww-tone-f"];

/** One huge number, then a ribbon that splits it into where the motion came from. */
export function YearInMotionScene({ slide, anim }: SceneProps<"year-in-motion">) {
  const { total, unitLabel, breakdown, comparison } = slide.data;
  const parts = breakdown.filter((b) => b.value > 0);
  const sum = parts.reduce((s, b) => s + b.value, 0) || 1;
  return (
    <div className="ww-motion">
      <Kicker>{slide.kicker}</Kicker>
      <div className="ww-motion__hero">
        <NumberHeadline headline={slide.headline} value={total} anim={anim} delay={0.15} duration={2.2} className="ww-motion__headline" counterStyle={megaStyle(formatNumber(total), 30)} />
        <motion.p className="ww-motion__unit" {...enter(anim, 1.5)}>
          {unitLabel}
        </motion.p>
      </div>
      <div className="ww-motion__ribbon" role="img" aria-label={parts.map((p) => `${p.label}: ${formatNumber(p.value)}`).join(", ")}>
        {parts.map((p, i) => (
          <motion.span
            key={p.label}
            className={`ww-motion__seg ${TONES[i % TONES.length]}`}
            style={{ flexGrow: p.value / sum, transformOrigin: "left center" }}
            initial={anim ? { scaleX: 0 } : false}
            animate={{ scaleX: 1 }}
            transition={{ delay: 1.4 + i * 0.18, duration: 0.8, ease: EASE_OUT }}
          />
        ))}
      </div>
      <ul className="ww-motion__legend">
        {parts.map((p, i) => (
          <motion.li key={p.label} className="ww-motion__item" {...enter(anim, 1.6 + i * 0.12, { opacity: 0, x: -14 })}>
            <span className={`ww-motion__swatch ${TONES[i % TONES.length]}`} aria-hidden="true">
              <SourceGlyph source={p.source} />
            </span>
            <span className="ww-motion__label">{p.label}</span>
            <span className="ww-motion__value">{formatNumber(p.value)}</span>
          </motion.li>
        ))}
      </ul>
      {comparison && (
        <motion.p className="ww-motion__comparison" {...enter(anim, 2.6)}>
          {comparison}
        </motion.p>
      )}
    </div>
  );
}
