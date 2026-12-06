import { motion } from "motion/react";
import { megaStyle } from "../components/Counter";
import { NumberHeadline } from "../components/NumberHeadline";
import { Monogram } from "../components/Monogram";
import { formatNumber, monthIndex, shortMonth } from "../lib/format";
import { EASE_SNAP } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** New faces arrive month by month, stacking up along the year like a growing crowd. */
export function NewConnectionsScene({ slide, anim }: SceneProps<"new-connections">) {
  const { count, people } = slide.data;
  const byMonth: (typeof people)[] = Array.from({ length: 12 }, () => []);
  for (const p of [...people].sort((a, b) => a.firstMonth.localeCompare(b.firstMonth))) byMonth[monthIndex(p.firstMonth)]!.push(p);
  const maxStack = 4;
  const more = Math.max(0, count - people.length);
  let order = 0;

  return (
    <div className="ww-new">
      <Kicker>{slide.kicker}</Kicker>
      <NumberHeadline headline={slide.headline} value={count} anim={anim} delay={0.2} duration={1.6} className="ww-new__hero" counterStyle={megaStyle(formatNumber(count), 40, 60)} />
      <div className="ww-new__chart" role="img" aria-label={`First contact by month: ${people.map((p) => `${p.name} in ${shortMonth(monthIndex(p.firstMonth))}`).join(", ")}`}>
        {byMonth.map((list, m) => (
          <div key={m} className="ww-new__col">
            <div className="ww-new__stack">
              {list.slice(0, maxStack).map((p) => {
                const d = 0.9 + order++ * 0.11;
                return (
                  <motion.span
                    key={p.id}
                    className="ww-new__face"
                    initial={anim ? { y: -60, opacity: 0, scale: 0.4 } : false}
                    animate={{ y: 0, opacity: 1, scale: 1 }}
                    transition={{ delay: d, type: "spring", stiffness: 260, damping: 16 }}
                  >
                    <Monogram name={p.name} index={m} />
                  </motion.span>
                );
              })}
              {list.length > maxStack && <span className="ww-new__overflow">+{list.length - maxStack}</span>}
            </div>
            <span className={list.length ? "ww-new__month ww-new__month--on" : "ww-new__month"} aria-hidden="true">
              {shortMonth(m).slice(0, 1)}
            </span>
          </div>
        ))}
        <motion.span className="ww-new__axis" aria-hidden="true" initial={anim ? { scaleX: 0 } : false} animate={{ scaleX: 1 }} transition={{ delay: 0.6, duration: 1.2, ease: EASE_SNAP }} />
      </div>
      <ul className="ww-new__names">
        {people.slice(0, 8).map((p, i) => (
          <motion.li key={p.id} {...enter(anim, 2.2 + i * 0.06, { opacity: 0, y: 8 })}>
            <span className="ww-new__name">{p.name}</span>
            <span className="ww-new__since">{shortMonth(monthIndex(p.firstMonth))}</span>
          </motion.li>
        ))}
      </ul>
      {(more > 0 || people.length > 8) && (
        <motion.p className="ww-new__more" {...enter(anim, 2.8, { opacity: 0 })}>
          and {formatNumber(count - Math.min(8, people.length))} more
        </motion.p>
      )}
    </div>
  );
}
