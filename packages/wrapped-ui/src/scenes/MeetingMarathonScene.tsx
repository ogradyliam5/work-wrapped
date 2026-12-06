import { motion } from "motion/react";
import { Counter, megaStyle } from "../components/Counter";
import { Kinetic } from "../components/Kinetic";
import { formatNumber } from "../lib/format";
import { EASE_IN_OUT } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

type Comparison = SceneProps<"meeting-marathon">["slide"]["data"]["comparison"];

/**
 * The comparison label may be a lead-in ("Back to back, that's") or a description
 * ("full working weeks"). Render either without repeating the unit.
 */
export function describeComparison(c: Comparison): { lead?: string; value: string; caption?: string } {
  const num = formatNumber(c.value, Number.isInteger(c.value) ? 0 : 1);
  const label = c.label.trim();
  const unit = c.unit.trim();
  if (/(that's|that is|equal to|like|about|roughly|:)$/i.test(label)) return { lead: label, value: `${num} ${unit}`.trim() };
  const l = label.toLowerCase();
  const u = unit.toLowerCase();
  if (!label || l.includes(u) || u.includes(l)) return { lead: "That's", value: `${num} ${label.length > unit.length ? label : unit}`.trim() };
  return { value: `${num} ${unit}`.trim(), caption: label };
}

/**
 * A stopwatch that keeps lapping: each full ring is a fixed block of hours, so the
 * number of laps shows the scale of the calendar at a glance.
 */
export function MeetingMarathonScene({ slide, anim }: SceneProps<"meeting-marathon">) {
  const { hours, meetings, recurringSeries, comparison } = slide.data;
  const step = hours > 1600 ? 250 : hours > 800 ? 150 : 100;
  const laps = Math.min(10, hours / step);
  const fullRings = Math.floor(laps);
  const partial = laps - fullRings;
  const rings = Array.from({ length: Math.ceil(laps) || 1 }, (_, i) => (i < fullRings ? 1 : partial));
  const size = 300;
  const c = size / 2;
  const outer = 130;
  const gap = Math.min(14, (outer - 78) / Math.max(1, rings.length - 1));
  const lapDur = 0.55;
  const compare = describeComparison(comparison);
  // Big hour counts read better whole; the headline usually rounds them too.
  const hourDecimals = hours >= 100 || Number.isInteger(hours) ? 0 : 1;

  return (
    <div className="ww-meet">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-meet__headline" text={slide.headline} anim={anim} delay={0.1} />
      <div className="ww-meet__dial">
        <svg viewBox={`0 0 ${size} ${size}`} className="ww-meet__svg" aria-hidden="true">
          {Array.from({ length: 60 }, (_, i) => {
            const a = (i / 60) * Math.PI * 2;
            const r1 = outer + 6;
            const r2 = outer + (i % 5 === 0 ? 14 : 10);
            return <line key={i} className={i % 5 === 0 ? "ww-meet__tick ww-meet__tick--major" : "ww-meet__tick"} x1={c + r1 * Math.sin(a)} y1={c - r1 * Math.cos(a)} x2={c + r2 * Math.sin(a)} y2={c - r2 * Math.cos(a)} />;
          })}
          {rings.map((frac, i) => {
            const r = outer - i * gap;
            return (
              <g key={i}>
                <circle cx={c} cy={c} r={r} className="ww-meet__track" />
                <motion.circle
                  cx={c}
                  cy={c}
                  r={r}
                  className={i % 2 ? "ww-meet__lap ww-meet__lap--alt" : "ww-meet__lap"}
                  transform={`rotate(-90 ${c} ${c})`}
                  initial={anim ? { pathLength: 0 } : false}
                  animate={{ pathLength: Math.max(0.001, frac) }}
                  transition={{ delay: 0.6 + i * lapDur, duration: lapDur * Math.max(0.2, frac), ease: i === rings.length - 1 ? EASE_IN_OUT : "linear" }}
                />
              </g>
            );
          })}
        </svg>
        <div className="ww-meet__center">
          <Counter value={hours} decimals={hourDecimals} anim={anim} delay={0.6} duration={0.6 + rings.length * lapDur} className="ww-mega ww-meet__hours" style={megaStyle(formatNumber(hours, hourDecimals), 17, 44)} />
          <span className="ww-meet__unit">hours</span>
        </div>
      </div>
      <motion.p className="ww-meet__legend" {...enter(anim, 1.2, { opacity: 0 })}>
        Each ring is {step} hours
      </motion.p>
      <div className="ww-meet__stats">
        <motion.div className="ww-meet__stat" {...enter(anim, 1.6)}>
          <Counter value={meetings} anim={anim} delay={1.6} duration={1.4} className="ww-meet__statnum" />
          <span className="ww-meet__statlabel">meetings</span>
        </motion.div>
        <motion.div className="ww-meet__stat" {...enter(anim, 1.8)}>
          <Counter value={recurringSeries} anim={anim} delay={1.8} duration={1.2} className="ww-meet__statnum" />
          <span className="ww-meet__statlabel">recurring series</span>
        </motion.div>
      </div>
      <motion.p className="ww-meet__compare" {...enter(anim, 0.6 + rings.length * lapDur + 0.3)}>
        {compare.lead && <span className="ww-meet__comparelabel">{compare.lead}</span>}{" "}
        <strong className="ww-meet__comparevalue">{compare.value}</strong>
        {compare.caption && <span className="ww-meet__comparecaption">{compare.caption}</span>}
      </motion.p>
    </div>
  );
}
