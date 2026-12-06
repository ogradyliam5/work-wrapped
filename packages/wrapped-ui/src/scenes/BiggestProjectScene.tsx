import { motion } from "motion/react";
import { Counter } from "../components/Counter";
import { hash01, EASE_SNAP } from "../lib/cx";
import { shortDate, yearFraction } from "../lib/format";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** A poster for the project of the year: the name set huge, keywords stuck on like labels. */
export function BiggestProjectScene({ slide, anim }: SceneProps<"biggest-project">) {
  const { project, story, monthsActive, peakMonth, collaborators, milestones, keywords } = slide.data;
  const name = project.name;
  const longest = Math.max(...name.split(/\s+/).map((w) => w.length), 4);
  const nameSize = Math.min(27, 96 / (longest * 0.62));
  const shownMilestones = [...milestones].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  return (
    <div className="ww-big">
      <Kicker>{slide.kicker}</Kicker>
      <h2 className="ww-big__title">
        <span className="ww-sr">{slide.headline}</span>
        <motion.span
          aria-hidden="true"
          className="ww-big__name"
          style={{ fontSize: `${nameSize.toFixed(2)}cqw` }}
          initial={anim ? { fontStretch: "75%", letterSpacing: "0.2em", opacity: 0 } : false}
          animate={{ fontStretch: "86%", letterSpacing: "-0.03em", opacity: 1 }}
          transition={{ delay: 0.2, duration: 1.3, ease: EASE_SNAP }}
        >
          {name}
        </motion.span>
        <motion.span aria-hidden="true" className="ww-big__headline" {...enter(anim, 0.9)}>
          {slide.headline}
        </motion.span>
      </h2>
      <ul className="ww-big__tags" aria-label="Keywords">
        {keywords.slice(0, 6).map((k, i) => (
          <motion.li
            key={k}
            className={`ww-big__tag ww-big__tag--${i % 3}`}
            style={{ rotate: `${(hash01(k, 3) - 0.5) * 10}deg` }}
            initial={anim ? { scale: 1.8, opacity: 0 } : false}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 1.3 + i * 0.12, type: "spring", stiffness: 380, damping: 18 }}
          >
            {k}
          </motion.li>
        ))}
      </ul>
      <dl className="ww-big__stats">
        <motion.div {...enter(anim, 1.6)}>
          <dt>Months active</dt>
          <dd>
            <Counter value={monthsActive} anim={anim} delay={1.6} duration={1} />
          </dd>
        </motion.div>
        <motion.div {...enter(anim, 1.75)}>
          <dt>Busiest in</dt>
          <dd>{peakMonth.slice(0, 3)}</dd>
        </motion.div>
        <motion.div {...enter(anim, 1.9)}>
          <dt>Collaborators</dt>
          <dd>
            <Counter value={collaborators} anim={anim} delay={1.9} duration={1.1} />
          </dd>
        </motion.div>
      </dl>
      <motion.p className="ww-big__story" {...enter(anim, 2.2)}>
        {story}
      </motion.p>
      {shownMilestones.length > 0 && (
        <div className="ww-big__journey">
          {/* The year as a rail with a dot on each milestone's date; the list below names them. */}
          <div className="ww-big__line" aria-hidden="true">
            <span className="ww-big__end">Jan</span>
            <span className="ww-big__track">
              <motion.span className="ww-big__rail" initial={anim ? { scaleX: 0 } : false} animate={{ scaleX: 1 }} transition={{ delay: 2.4, duration: 1.2, ease: EASE_SNAP }} />
              {shownMilestones.map((m, i) => (
                <motion.span key={`${m.date}-${m.title}`} className="ww-big__msdot" style={{ left: `${yearFraction(m.date) * 100}%` }} {...enter(anim, 2.5 + i * 0.15, { opacity: 0, scale: 0 }, 0.4)} />
              ))}
            </span>
            <span className="ww-big__end">Dec</span>
          </div>
          <ol className="ww-big__mslist" aria-label="Milestones">
            {shownMilestones.map((m, i) => (
              <motion.li key={`${m.date}-${m.title}`} {...enter(anim, 2.7 + i * 0.15, { opacity: 0, y: 8 })}>
                <span className="ww-big__msdate">{shortDate(m.date)}</span>
                <span className="ww-big__mstitle">{m.title}</span>
              </motion.li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
