import type { CSSProperties } from "react";
import { motion } from "motion/react";
import { Counter } from "./Counter";
import { Kinetic } from "./Kinetic";
import { splitHeadline } from "../lib/format";
import { cx, EASE_SNAP } from "../lib/cx";

export interface NumberHeadlineProps {
  headline: string;
  value: number;
  anim: boolean;
  className?: string;
  counterClassName?: string;
  counterStyle?: CSSProperties;
  delay?: number;
  duration?: number;
  /** Hide the number visually (e.g. when a chart shows it) and keep only the words. */
  wordsOnly?: boolean;
}

/**
 * A headline with its number pulled out and set huge:
 * "You set" / 14,286 / "pieces of work in motion". Screen readers hear the sentence once.
 */
export function NumberHeadline({ headline, value, anim, className, counterClassName, counterStyle, delay = 0.2, duration = 2, wordsOnly }: NumberHeadlineProps) {
  const split = splitHeadline(headline, value);
  if (!split) {
    return (
      <div className={cx("ww-numhead", className)}>
        <Kinetic as="h2" text={headline} anim={anim} delay={delay} className="ww-numhead__plain" />
        {!wordsOnly && <Counter value={value} anim={anim} delay={delay + 0.3} duration={duration} className={cx("ww-mega", counterClassName)} style={counterStyle} />}
      </div>
    );
  }
  return (
    <h2 className={cx("ww-numhead", className)}>
      <span className="ww-sr">{headline}</span>
      {split.before && (
        <motion.span aria-hidden="true" className="ww-numhead__before" initial={anim ? { opacity: 0, y: 14 } : false} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: 0.6, ease: EASE_SNAP }}>
          {split.before}
        </motion.span>
      )}
      {!wordsOnly && (
        <span aria-hidden="true" className="ww-numhead__num">
          <Counter value={value} anim={anim} delay={delay + 0.25} duration={duration} className={cx("ww-mega", counterClassName)} style={counterStyle} />
        </span>
      )}
      {split.after && (
        <motion.span
          aria-hidden="true"
          className="ww-numhead__after"
          initial={anim ? { opacity: 0, y: 18 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: delay + (wordsOnly ? 0.1 : duration * 0.55), duration: 0.7, ease: EASE_SNAP }}
        >
          {split.after}
        </motion.span>
      )}
    </h2>
  );
}
