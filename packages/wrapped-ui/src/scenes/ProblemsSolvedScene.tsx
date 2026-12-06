import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { evidenceForMoment, TentativeNote } from "../components/Honesty";
import { isTentative, shortDate } from "../lib/format";
import { tanglePaths } from "../lib/paths";
import { cx, EASE_IN_OUT } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** Each problem starts as a knot and is pulled straight. */
export function ProblemsSolvedScene({ slide, anim }: SceneProps<"problems-solved">) {
  const items = slide.data.items.slice(0, 4);
  return (
    <div className="ww-knots">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-knots__headline" text={slide.headline} anim={anim} delay={0.1} />
      <ol className="ww-knots__list">
        {items.map((it, i) => {
          const { tangled, straight } = tanglePaths(i + 3, 300, 30);
          const tentative = isTentative(it.confidence);
          const t0 = 0.7 + i * 0.55;
          return (
            <li key={it.eventId} className={cx("ww-knots__item", tentative && "ww-knots__item--tentative")}>
              <svg className="ww-knots__rope" viewBox="-6 -4 316 68" preserveAspectRatio="none" aria-hidden="true">
                <motion.path
                  d={straight}
                  className="ww-knots__path"
                  initial={anim ? { d: tangled, pathLength: 0 } : false}
                  animate={anim ? { d: [tangled, tangled, straight], pathLength: [0, 1, 1] } : { d: straight, pathLength: 1 }}
                  transition={{ delay: t0, duration: 1.6, times: [0, 0.35, 1], ease: EASE_IN_OUT }}
                />
                {/* A zero-length segment with a round cap stays circular however the rope is stretched. */}
                <motion.path d="M300 30 L300.01 30" className="ww-knots__end" {...enter(anim, t0 + 1.5, { opacity: 0 })} />
              </svg>
              <motion.div className="ww-knots__text" {...enter(anim, t0 + 0.9, { opacity: 0, y: 10 })}>
                <span className="ww-knots__meta">
                  {shortDate(it.date)}
                  {it.projectName ? `, ${it.projectName}` : ""}
                </span>
                <h3 className="ww-knots__title">{it.title}</h3>
                {it.detail && <p className="ww-knots__detail">{it.detail}</p>}
                {tentative && <TentativeNote confidence={it.confidence} evidenceIds={evidenceForMoment(it, slide)} subject={it.title} />}
              </motion.div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
