import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { evidenceForMoment, TentativeNote } from "../components/Honesty";
import { isTentative, longDate } from "../lib/format";
import { polar } from "../lib/paths";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

function burstPath(points = 14, outer = 100, inner = 74): string {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const [x, y] = polar(100, 100, i % 2 ? inner : outer, (i / (points * 2)) * 360);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return `M${pts.join(" L")} Z`;
}

/** The plot twist: a starburst, a tilted card, and the reason it's interesting. */
export function UnexpectedScene({ slide, anim }: SceneProps<"unexpected">) {
  const { moment, whyInteresting } = slide.data;
  const tentative = isTentative(moment.confidence);
  return (
    <div className="ww-twist">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-twist__headline" text={slide.headline} anim={anim} delay={0.1} mode="drop" stagger={0.07} />
      <div className="ww-twist__stage">
        <motion.div className="ww-twist__burstwrap" initial={anim ? { scale: 0, rotate: -90 } : false} animate={{ scale: 1, rotate: 0 }} transition={{ delay: 0.9, type: "spring", stiffness: 120, damping: 12 }}>
          <svg className="ww-twist__burst" viewBox="0 0 200 200" aria-hidden="true">
            <path d={burstPath()} />
          </svg>
          <span className="ww-twist__glyph" aria-hidden="true">
            ?!
          </span>
        </motion.div>
        <motion.div className="ww-twist__card" initial={anim ? { y: 80, rotate: 8, opacity: 0 } : false} animate={{ y: 0, rotate: -3, opacity: 1 }} transition={{ delay: 1.5, type: "spring", stiffness: 140, damping: 15 }}>
          <span className="ww-twist__date">{longDate(moment.date)}</span>
          <h3 className="ww-twist__title">{moment.title}</h3>
          {moment.detail && <p className="ww-twist__detail">{moment.detail}</p>}
          {tentative && <TentativeNote confidence={moment.confidence} evidenceIds={evidenceForMoment(moment, slide)} subject={moment.title} />}
        </motion.div>
      </div>
      <motion.p className="ww-twist__why" {...enter(anim, 2.3)}>
        {whyInteresting}
      </motion.p>
    </div>
  );
}
