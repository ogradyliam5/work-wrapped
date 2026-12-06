import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { evidenceForMoment, TentativeNote } from "../components/Honesty";
import { dayOfMonth, eventLabel, isTentative, monthIndex, shortMonth } from "../lib/format";
import { cx } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** Tear-off calendar pages for the days that mattered. Uncertain days are drawn with dashed edges. */
export function StandoutMomentsScene({ slide, anim }: SceneProps<"standout-moments">) {
  const moments = [...slide.data.moments].slice(0, 4).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div className="ww-standout">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-standout__headline" text={slide.headline} anim={anim} delay={0.1} />
      <ol className="ww-standout__list">
        {moments.map((m, i) => {
          const tentative = isTentative(m.confidence);
          return (
            <motion.li
              key={m.eventId}
              className={cx("ww-standout__item", tentative && "ww-standout__item--tentative")}
              initial={anim ? { opacity: 0, rotateX: -80, y: -10 } : false}
              animate={{ opacity: 1, rotateX: 0, y: 0 }}
              transition={{ delay: 0.6 + i * 0.32, duration: 0.8, ease: [0.3, 1.4, 0.5, 1] }}
              style={{ transformOrigin: "top center", transformPerspective: 600 }}
            >
              <div className="ww-standout__page" aria-hidden="true">
                <span className="ww-standout__month">{shortMonth(monthIndex(m.date))}</span>
                <span className="ww-standout__day">{dayOfMonth(m.date)}</span>
              </div>
              <div className="ww-standout__body">
                <span className="ww-standout__type">
                  {eventLabel(m.type)}
                  {m.projectName ? `, ${m.projectName}` : ""}
                </span>
                <h3 className="ww-standout__title">
                  <span className="ww-sr">{`${dayOfMonth(m.date)} ${shortMonth(monthIndex(m.date))}: `}</span>
                  {m.title}
                </h3>
                {m.detail && <p className="ww-standout__detail">{m.detail}</p>}
                {tentative && <TentativeNote confidence={m.confidence} evidenceIds={evidenceForMoment(m, slide)} subject={m.title} />}
              </div>
            </motion.li>
          );
        })}
      </ol>
    </div>
  );
}
