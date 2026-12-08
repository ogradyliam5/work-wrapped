import { useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { shortDate, shortMonth } from "../lib/format";
import { EASE_IN_OUT } from "../lib/cx";
import { fitLabels, monthTicks, spanFraction, timelineSpan, type LabelFit } from "../lib/timeline";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

const KIND_LABEL: Record<string, string> = {
  milestone: "Milestone",
  achievement: "Achievement",
  "project-start": "Project start",
  "project-peak": "Project peak",
  "new-collaborator": "New collaborator",
  recognition: "Recognition",
  growth: "Growth",
};

/** Which labels stay longest when room runs out (lower stays). */
const KIND_PRIORITY: Record<string, number> = {
  milestone: 0,
  achievement: 1,
  recognition: 1,
  growth: 2,
  "project-start": 3,
  "project-peak": 4,
  "new-collaborator": 5,
};

/** Space between labels, in pixels. */
const LABEL_GAP = 5;
/** Body classes that force every label wrapped, or on one line, while the scene measures them. */
const MEASURE_NATURAL = "ww-tl__body--natural";
const MEASURE_COMPACT = "ww-tl__body--compact";

/**
 * Spread labels so they never collide, while dots stay on their true dates. Percentages, used
 * only until the scene has been measured (and where it can't be, as in tests).
 */
export function spreadPositions(ideal: number[], gap: number, min = 0, max = 100): number[] {
  const out = [...ideal];
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i]!, i > 0 ? out[i - 1]! + gap : min);
  for (let i = out.length - 1; i >= 0; i--) out[i] = Math.min(out[i]!, i < out.length - 1 ? out[i + 1]! - gap : max);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i]!, i > 0 ? out[i - 1]! + gap * 0.6 : min);
  return out;
}

type Measured = LabelFit & { height: number };

const sameFit = (a: Measured | null, b: Measured) =>
  !!a &&
  a.height === b.height &&
  a.centres.length === b.centres.length &&
  a.compact.every((c, i) => c === b.compact[i]) &&
  a.dropped.every((d, i) => d === b.dropped[i]) &&
  a.centres.every((c, i) => Math.abs(c - b.centres[i]!) < 0.5);

const DRAW = 2.6;

/** The story's period drawn as a single line down the screen; moments light up as it passes. */
export function MilestonesTimelineScene({ slide, anim }: SceneProps<"milestones-timeline">) {
  const entries = [...slide.data.entries].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 14);
  const span = timelineSpan(
    entries.map((e) => e.date),
    slide.data.start,
    slide.data.end,
  );
  const ideal = entries.map((e) => spanFraction(e.date, span) * 100);
  const priority = entries.map((e) => KIND_PRIORITY[e.kind] ?? 3);

  const bodyRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Measured | null>(null);
  const latest = useRef({ ideal, priority });
  latest.current = { ideal, priority };
  const layoutKey = `${span.start}:${span.end}:${entries.map((e) => `${e.date}|${e.kind}|${e.label}`).join("\n")}`;

  // Measure the labels as they really render (wrapped, then on one line) and place them so none overlap.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () => {
      const height = body.clientHeight;
      const labels = Array.from(body.querySelectorAll<HTMLElement>(".ww-tl__labelin"));
      if (!height || labels.length !== latest.current.ideal.length) return;
      body.classList.add(MEASURE_NATURAL);
      const natural = labels.map((el) => el.offsetHeight);
      body.classList.replace(MEASURE_NATURAL, MEASURE_COMPACT);
      const compact = labels.map((el) => el.offsetHeight);
      body.classList.remove(MEASURE_COMPACT);
      const next: Measured = {
        height,
        ...fitLabels({ ideal: latest.current.ideal.map((p) => (p / 100) * height), natural, compact, priority: latest.current.priority, height, gap: LABEL_GAP }),
      };
      setFit((prev) => (sameFit(prev, next) ? prev : next));
    };
    measure();
    let live = true;
    void document.fonts?.ready.then(() => live && measure());
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => measure());
    observer?.observe(body);
    return () => {
      live = false;
      observer?.disconnect();
    };
  }, [layoutKey]);

  const measured = fit && fit.centres.length === entries.length ? fit : null;
  const fallbackGap = Math.min(100 / Math.max(1, entries.length), 7.6);
  const placed = measured ? measured.centres.map((c) => (c / measured.height) * 100) : spreadPositions(ideal, fallbackGap, 0, 100 - fallbackGap * 0.4);
  const dropped = measured?.dropped ?? entries.map(() => false);
  const shortened = measured?.compact ?? entries.map(() => false);
  const ticks = monthTicks(span, measured?.height ?? 400);

  return (
    <div className="ww-tl">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-tl__headline" text={slide.headline} anim={anim} delay={0.1} />
      <div ref={bodyRef} className="ww-tl__body">
        <div className="ww-tl__months" aria-hidden="true">
          {ticks.map((t) => (
            <motion.span key={`${t.year}-${t.month}`} style={{ top: `${t.fraction * 100}%` }} {...enter(anim, 0.4 + t.fraction * DRAW, { opacity: 0 }, 0.3)}>
              {shortMonth(t.month)}
              {t.showYear ? <span className="ww-tl__year">{t.year}</span> : null}
            </motion.span>
          ))}
        </div>
        <motion.span className="ww-tl__spine" aria-hidden="true" style={{ transformOrigin: "top" }} initial={anim ? { scaleY: 0 } : false} animate={{ scaleY: 1 }} transition={{ delay: 0.4, duration: DRAW, ease: EASE_IN_OUT }} />
        <svg className="ww-tl__links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {entries.map((e, i) =>
            dropped[i] ? null : (
              <motion.path key={`${e.date}-${i}`} d={`M0 ${ideal[i]!.toFixed(2)} C40 ${ideal[i]!.toFixed(2)} 60 ${placed[i]!.toFixed(2)} 100 ${placed[i]!.toFixed(2)}`} className="ww-tl__link" {...enter(anim, 0.5 + (ideal[i]! / 100) * DRAW, { opacity: 0 }, 0.3)} />
            ),
          )}
        </svg>
        <ol className="ww-tl__list">
          {entries.map((e, i) => (
            <li key={`${e.date}-${i}`} className={`ww-tl__entry ww-tl__entry--${e.kind}${dropped[i] ? " ww-tl__entry--dropped" : ""}`}>
              {dropped[i] ? null : <motion.span className="ww-tl__dot" style={{ top: `${ideal[i]!}%` }} aria-hidden="true" {...enter(anim, 0.4 + (ideal[i]! / 100) * DRAW, { opacity: 0, scale: 0 }, 0.4)} />}
              <motion.span className={`ww-tl__label${shortened[i] ? " ww-tl__label--compact" : ""}`} style={{ top: `${placed[i]!}%` }} {...enter(anim, 0.5 + (ideal[i]! / 100) * DRAW, { opacity: 0, x: -12 }, 0.5)}>
                <span className="ww-tl__labelin">
                  <span className="ww-tl__date">{shortDate(e.date)}</span>
                  <span className="ww-tl__text" title={shortened[i] ? e.label : undefined}>
                    {e.label}
                  </span>
                  <span className="ww-sr">{`, ${KIND_LABEL[e.kind] ?? e.kind}`}</span>
                </span>
              </motion.span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
