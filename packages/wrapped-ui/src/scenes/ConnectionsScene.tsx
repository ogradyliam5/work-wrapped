import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { Monogram } from "../components/Monogram";
import { formatNumber, longMonth, monthIndex } from "../lib/format";
import { arcPath } from "../lib/paths";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

type Person = SceneProps<"connections">["slide"]["data"]["people"][number];

function presence(p: Person): string {
  const from = longMonth(monthIndex(p.since));
  if (p.activeMonths >= 12) return "Every month of the year";
  return `${p.activeMonths} ${p.activeMonths === 1 ? "month" : "months"}, from ${from}`;
}

function MonthMeter({ active, anim, delay }: { active: number; anim: boolean; delay: number }) {
  return (
    <span className="ww-conn__meter" aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => (
        <motion.span key={i} className={i < active ? "ww-conn__tick ww-conn__tick--on" : "ww-conn__tick"} {...enter(anim, delay + i * 0.03, { opacity: 0, scaleY: 0.2 }, 0.4)} />
      ))}
    </span>
  );
}

/** Twelve segments around the hero's monogram: how many months of the year they were there. */
function MonthRing({ active, anim, delay }: { active: number; anim: boolean; delay: number }) {
  const segs = 12;
  const gap = 5;
  return (
    <svg className="ww-conn__ring" viewBox="0 0 100 100" aria-hidden="true">
      {Array.from({ length: segs }, (_, i) => {
        const a0 = (i / segs) * 360 + gap / 2;
        const a1 = ((i + 1) / segs) * 360 - gap / 2;
        return (
          <motion.path
            key={i}
            d={arcPath(50, 50, 45, a0, a1)}
            className={i < active ? "ww-conn__seg ww-conn__seg--on" : "ww-conn__seg"}
            initial={anim ? { pathLength: 0 } : false}
            animate={{ pathLength: 1 }}
            transition={{ delay: delay + i * 0.06, duration: 0.3 }}
          />
        );
      })}
    </svg>
  );
}

function ChannelSplit({ p }: { p: Person }) {
  const t = Math.max(1, p.channels.mail + p.channels.chat + p.channels.meetings);
  return (
    <span className="ww-conn__split" role="img" aria-label={`${formatNumber(p.channels.chat)} chats, ${formatNumber(p.channels.mail)} emails, ${formatNumber(p.channels.meetings)} meetings`}>
      <span className="ww-conn__ch ww-conn__ch--chat" style={{ flexGrow: p.channels.chat / t }} />
      <span className="ww-conn__ch ww-conn__ch--mail" style={{ flexGrow: p.channels.mail / t }} />
      <span className="ww-conn__ch ww-conn__ch--meet" style={{ flexGrow: p.channels.meetings / t }} />
    </span>
  );
}

/** The constant companions of the year: one hero, a short supporting cast. */
export function ConnectionsScene({ slide, anim }: SceneProps<"connections">) {
  const people = slide.data.people.slice(0, 5);
  const [hero, ...rest] = people;
  return (
    <div className="ww-conn">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-conn__headline" text={slide.headline} anim={anim} delay={0.1} />
      {hero && (
        <div className="ww-conn__hero">
          <motion.div className="ww-conn__orbit" {...enter(anim, 0.5, { opacity: 0, scale: 0.6, rotate: -40 })}>
            <MonthRing active={hero.activeMonths} anim={anim} delay={0.9} />
            <Monogram name={hero.name} index={0} className="ww-conn__heromono" />
          </motion.div>
          <motion.div className="ww-conn__herotext" {...enter(anim, 0.8, { opacity: 0, x: 24 })}>
            <h3 className="ww-conn__heroname">{hero.name}</h3>
            <p className="ww-conn__presence">{presence(hero)}</p>
            <ChannelSplit p={hero} />
          </motion.div>
        </div>
      )}
      <ul className="ww-conn__list">
        {rest.map((p, i) => (
          <motion.li key={p.id} className="ww-conn__row" {...enter(anim, 1.3 + i * 0.16, { opacity: 0, x: i % 2 ? 30 : -30 })}>
            <Monogram name={p.name} index={i + 1} className="ww-conn__mono" />
            <div className="ww-conn__rowtext">
              <span className="ww-conn__name">{p.name}</span>
              <span className="ww-conn__sub">{presence(p)}</span>
            </div>
            <div className="ww-conn__rowviz">
              <MonthMeter active={p.activeMonths} anim={anim} delay={1.5 + i * 0.16} />
              <ChannelSplit p={p} />
            </div>
          </motion.li>
        ))}
      </ul>
      <motion.p className="ww-conn__key" {...enter(anim, 2.4, { opacity: 0 })} aria-hidden="true">
        <span className="ww-conn__keyitem">
          <span className="ww-conn__ch ww-conn__ch--chat" /> Chat
        </span>
        <span className="ww-conn__keyitem">
          <span className="ww-conn__ch ww-conn__ch--mail" /> Email
        </span>
        <span className="ww-conn__keyitem">
          <span className="ww-conn__ch ww-conn__ch--meet" /> Meetings
        </span>
        <span className="ww-conn__keyitem">
          <span className="ww-conn__tick ww-conn__tick--on" /> Active month
        </span>
      </motion.p>
    </div>
  );
}
