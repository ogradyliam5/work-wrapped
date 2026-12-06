import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { formatNumber, monthIndex, shortMonth } from "../lib/format";
import { polar } from "../lib/paths";
import { EASE_OUT } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** The year as a clock face: twelve spokes swept clockwise, the peak month standing proud. */
export function RhythmScene({ slide, anim }: SceneProps<"rhythm">) {
  const { months, peak, weekdays, peakWeekday, metricLabel } = slide.data;
  const max = Math.max(1, ...months.map((m) => m.value));
  const size = 320;
  const c = size / 2;
  const r0 = 50;
  const span = 74;
  const n = Math.max(12, months.length);
  const wMax = Math.max(1, ...weekdays.map((w) => w.value));
  const wPeak = weekdays.reduce((best, w) => (w.value > (best?.value ?? -1) ? w : best), weekdays[0]);

  return (
    <div className="ww-rhythm">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-rhythm__headline" text={slide.headline} anim={anim} delay={0.1} />
      <div className="ww-rhythm__clock">
        <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${metricLabel} by month: ${months.map((m) => `${m.label} ${formatNumber(m.value)}`).join(", ")}`}>
          <circle cx={c} cy={c} r={r0 - 10} className="ww-rhythm__hub" />
          <circle cx={c} cy={c} r={r0 + span} className="ww-rhythm__orbit" />
          {months.map((m, i) => {
            const deg = (i / n) * 360;
            const len = 6 + (m.value / max) * span;
            const [x1, y1] = polar(c, c, r0, deg);
            const [x2, y2] = polar(c, c, r0 + len, deg);
            const [lx, ly] = polar(c, c, r0 + span + 27, deg);
            const isPeak = m.month === peak.month;
            return (
              <g key={m.month}>
                {isPeak && (
                  <motion.line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    className="ww-rhythm__spoke-outline"
                    initial={anim ? { pathLength: 0 } : false}
                    animate={{ pathLength: 1 }}
                    transition={{ delay: 0.5 + i * 0.09, duration: 0.6, ease: EASE_OUT }}
                  />
                )}
                <motion.line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  className={isPeak ? "ww-rhythm__spoke ww-rhythm__spoke--peak" : "ww-rhythm__spoke"}
                  initial={anim ? { pathLength: 0 } : false}
                  animate={{ pathLength: 1 }}
                  transition={{ delay: 0.5 + i * 0.09, duration: 0.6, ease: EASE_OUT }}
                />
                <text x={lx} y={ly} className={isPeak ? "ww-rhythm__mlabel ww-rhythm__mlabel--peak" : "ww-rhythm__mlabel"} textAnchor="middle" dominantBaseline="central">
                  {shortMonth(monthIndex(m.month)) || m.label}
                </text>
              </g>
            );
          })}
        </svg>
        <motion.div className="ww-rhythm__center" {...enter(anim, 1.7, { opacity: 0, scale: 0.6 })}>
          <span className="ww-rhythm__peak">{shortMonth(monthIndex(peak.month))}</span>
          <span className="ww-rhythm__peakval">{formatNumber(peak.value)}</span>
        </motion.div>
      </div>
      <div className="ww-rhythm__week">
        <motion.p className="ww-rhythm__weeklabel" {...enter(anim, 2.0)}>
          Busiest weekday: <strong>{peakWeekday}</strong>
        </motion.p>
        <div className="ww-rhythm__bars" role="img" aria-label={`${metricLabel} by weekday: ${weekdays.map((w) => `${w.label} ${formatNumber(w.value)}`).join(", ")}`}>
          {weekdays.map((w, i) => (
            <div key={w.day} className="ww-rhythm__col">
              <div className="ww-rhythm__barwrap">
                <motion.span
                  className={w === wPeak ? "ww-rhythm__bar ww-rhythm__bar--peak" : "ww-rhythm__bar"}
                  style={{ height: `${Math.max(3, (w.value / wMax) * 100)}%`, transformOrigin: "bottom" }}
                  initial={anim ? { scaleY: 0 } : false}
                  animate={{ scaleY: 1 }}
                  transition={{ delay: 2.1 + i * 0.07, duration: 0.6, ease: EASE_OUT }}
                />
              </div>
              <span className="ww-rhythm__day" aria-hidden="true">
                {w.label.slice(0, 2)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
