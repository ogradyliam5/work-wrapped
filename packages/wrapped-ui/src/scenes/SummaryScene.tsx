import { motion } from "motion/react";
import { YearGrid } from "../components/YearGrid";
import { Wordmark } from "../components/Wordmark";
import { usePlayer } from "../context";
import { yearFromLabel } from "../lib/format";
import { EASE_SNAP } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

const MODE_NOTE: Record<string, string> = {
  analytics: "Built from activity patterns",
  standard: "Built with Microsoft 365 Copilot",
  "premium-cowork": "Researched with Copilot",
  "premium-harness": "Researched with Copilot",
};

/** The recap card: everything on one poster, designed to be screenshotted and shared. */
export function SummaryScene({ slide, anim }: SceneProps<"summary">) {
  const d = slide.data;
  const { mode } = usePlayer();
  const year = d.year ?? yearFromLabel(d.periodLabel) ?? "";
  const lists: { title: string; items: string[] }[] = [
    { title: "Top projects", items: d.topProjects.slice(0, 3) },
    { title: "Themes", items: d.topThemes.slice(0, 3) },
    { title: "Alongside", items: d.topCollaborators.slice(0, 3) },
  ].filter((l) => l.items.length > 0);

  return (
    <div className="ww-sum">
      <Kicker className="ww-sum__kicker">{slide.kicker}</Kicker>
      <motion.article
        className="ww-sum__card"
        aria-labelledby={`${slide.id}-title`}
        initial={anim ? { y: 60, rotate: -4, opacity: 0 } : false}
        animate={{ y: 0, rotate: 0, opacity: 1 }}
        transition={{ delay: 0.2, duration: 1, ease: EASE_SNAP }}
      >
        <header className="ww-sum__head">
          <YearGrid text={year} anim={anim} className="ww-sum__grid" delayMs={500} />
          <h2 className="ww-sum__title" id={`${slide.id}-title`}>
            <span className="ww-sr">{slide.headline}</span>
            <span aria-hidden="true" className="ww-sum__name">
              {d.firstName}
            </span>
            <span aria-hidden="true" className="ww-sum__period">
              {d.periodLabel} at work
            </span>
          </h2>
        </header>
        <dl className="ww-sum__stats">
          {d.stats.slice(0, 4).map((s, i) => (
            <motion.div key={s.label} className="ww-sum__stat" {...enter(anim, 0.9 + i * 0.1, { opacity: 0, y: 12 })}>
              <dt>{s.label}</dt>
              <dd>{s.value}</dd>
            </motion.div>
          ))}
        </dl>
        {(d.archetype || d.definingAchievement) && (
          <motion.div className="ww-sum__band" {...enter(anim, 1.4, { opacity: 0, scaleX: 0.8 })}>
            {d.definingAchievement && (
              <p className="ww-sum__defining">
                <span className="ww-sum__bandlabel">Defining moment</span>
                <span className="ww-sum__bandvalue">{d.definingAchievement}</span>
              </p>
            )}
            {d.archetype && (
              <p className="ww-sum__arch">
                <span className="ww-sum__bandlabel">Work style</span>
                <span className="ww-sum__bandvalue">{d.archetype}</span>
              </p>
            )}
          </motion.div>
        )}
        <div className="ww-sum__lists">
          {lists.map((l, i) => (
            <motion.section key={l.title} className="ww-sum__list" {...enter(anim, 1.7 + i * 0.12, { opacity: 0, y: 10 })}>
              <h3>{l.title}</h3>
              <ol>
                {l.items.map((it) => (
                  <li key={it}>{it}</li>
                ))}
              </ol>
            </motion.section>
          ))}
        </div>
        <footer className="ww-sum__foot">
          <Wordmark compact />
          {mode && MODE_NOTE[mode] && <span className="ww-sum__mode">{MODE_NOTE[mode]}</span>}
        </footer>
      </motion.article>
    </div>
  );
}
