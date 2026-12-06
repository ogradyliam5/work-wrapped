import { motion } from "motion/react";
import { Counter } from "../components/Counter";
import { Kinetic } from "../components/Kinetic";
import { cx, EASE_SNAP } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** Bars that race out to their share of the year. Inferred projects are drawn as outlines. */
export function TopProjectsScene({ slide, anim }: SceneProps<"top-projects">) {
  const projects = slide.data.projects.slice(0, 6);
  const max = Math.max(0.0001, ...projects.map((p) => p.share));
  const anyInferred = projects.some((p) => p.inferred);
  return (
    <div className="ww-top">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-top__headline" text={slide.headline} anim={anim} delay={0.1} mode="drop" />
      <ol className="ww-top__list">
        {projects.map((p, i) => {
          const pct = Math.round(p.share * 1000) / 10;
          return (
            <motion.li key={p.id} className={cx("ww-top__row", i === 0 && "ww-top__row--lead", p.inferred && "ww-top__row--inferred")} {...enter(anim, 0.6 + i * 0.16, { opacity: 0, y: 16 })}>
              <div className="ww-top__label">
                <span className="ww-top__name">{p.name}</span>
                <Counter value={pct} decimals={Number.isInteger(pct) ? 0 : 1} suffix="%" anim={anim} delay={0.8 + i * 0.16} duration={1.3} className="ww-top__share" />
              </div>
              <div className="ww-top__track">
                <motion.span
                  className="ww-top__bar"
                  style={{ width: `${Math.max(4, (p.share / max) * 100)}%`, transformOrigin: "left center" }}
                  initial={anim ? { scaleX: 0 } : false}
                  animate={{ scaleX: 1 }}
                  transition={{ delay: 0.8 + i * 0.16, duration: 1.1, ease: EASE_SNAP }}
                />
              </div>
              <span className="ww-top__meta">
                {p.months} {p.months === 1 ? "month" : "months"} active{p.inferred ? ", inferred" : ""}
              </span>
            </motion.li>
          );
        })}
      </ol>
      {anyInferred && (
        <motion.p className="ww-top__note" {...enter(anim, 2.2, { opacity: 0 })}>
          <span className="ww-top__notekey" aria-hidden="true" />
          Outlined bars are projects we inferred from your activity. Rename or hide them any time.
        </motion.p>
      )}
    </div>
  );
}
