import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { evidenceForMoment, TentativeNote } from "../components/Honesty";
import { eventLabel, isTentative, shortDate } from "../lib/format";
import { cx, EASE_SNAP } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** A staircase climbing through the year: each step is something you took on or earned. */
export function GrowthScene({ slide, anim }: SceneProps<"growth">) {
  const items = [...slide.data.items].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  const n = items.length;
  return (
    <div className="ww-growth">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-growth__headline" text={slide.headline} anim={anim} delay={0.1} mode="stretch" />
      <ol className="ww-growth__stairs" style={{ ["--n" as string]: n }}>
        {items.map((it, i) => {
          const tentative = isTentative(it.confidence);
          return (
            <li key={it.eventId} className={cx("ww-growth__step", tentative && "ww-growth__step--tentative")} style={{ ["--i" as string]: i }}>
              <motion.div className="ww-growth__text" {...enter(anim, 0.9 + i * 0.45, { opacity: 0, y: 14 })}>
                <span className="ww-growth__meta">
                  {eventLabel(it.type)}, {shortDate(it.date)}
                </span>
                <h3 className="ww-growth__title">{it.title}</h3>
                {it.detail && <p className="ww-growth__detail">{it.detail}</p>}
                {tentative && <TentativeNote confidence={it.confidence} evidenceIds={evidenceForMoment(it, slide)} subject={it.title} />}
              </motion.div>
              <motion.span
                className="ww-growth__tread"
                aria-hidden="true"
                style={{ transformOrigin: "left center" }}
                initial={anim ? { scaleX: 0 } : false}
                animate={{ scaleX: 1 }}
                transition={{ delay: 0.6 + i * 0.45, duration: 0.7, ease: EASE_SNAP }}
              />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
