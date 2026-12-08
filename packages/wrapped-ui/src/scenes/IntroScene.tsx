import { motion } from "motion/react";
import { YearGrid } from "../components/YearGrid";
import { Wordmark } from "../components/Wordmark";
import { yearFromLabel } from "../lib/format";
import { EASE_SNAP } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** Where the story was built: only a story built in this browser may say "on this device". */
const MADE_LINE = {
  device: "Made from your activity patterns on this device",
  server: "Made from your activity patterns",
} as const;

/** Opening: the year written in calendar days, then a giant first name stretching into place. */
export function IntroScene({ slide, anim }: SceneProps<"intro">) {
  const { firstName, periodLabel, tagline } = slide.data;
  const madeLine = MADE_LINE[slide.data.builtOn ?? "device"];
  const year = slide.data.year ?? yearFromLabel(periodLabel) ?? "";
  const nameSize = Math.min(28, 84 / Math.max(3, firstName.length * 0.66));
  return (
    <div className="ww-intro">
      <motion.div className="ww-intro__top" {...enter(anim, 0, { opacity: 0 })}>
        <Kicker>{slide.kicker}</Kicker>
        <span className="ww-intro__period">{periodLabel}</span>
      </motion.div>
      <YearGrid text={year} anim={anim} className="ww-intro__grid" delayMs={150} />
      <div className="ww-intro__hero">
        <h1 className="ww-intro__title">
          <span className="ww-sr">{`${firstName}. ${slide.headline}`}</span>
          <motion.span
            aria-hidden="true"
            className="ww-intro__name"
            style={{ fontSize: `${nameSize.toFixed(2)}cqw` }}
            initial={anim ? { fontStretch: "75%", opacity: 0, y: "30%" } : false}
            animate={{ fontStretch: "100%", opacity: 1, y: "0%" }}
            transition={{ delay: 1.3, duration: 1.2, ease: EASE_SNAP }}
          >
            {firstName}
          </motion.span>
          <motion.span aria-hidden="true" className="ww-intro__headline" {...enter(anim, 1.9, { opacity: 0, y: 18 })}>
            {slide.headline}
          </motion.span>
        </h1>
      </div>
      <motion.div className="ww-intro__foot" {...enter(anim, 2.5, { opacity: 0, y: 12 })}>
        <p className="ww-intro__tagline">
          {tagline.split(/(?<=\.)\s+/).map((line, i) => (
            <span key={i}>{line}</span>
          ))}
        </p>
        <Wordmark />
        <p className="ww-intro__mode">{madeLine}</p>
      </motion.div>
    </div>
  );
}
