import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useHold, usePlayer } from "../context";
import { evidenceForMoment, TentativeNote } from "../components/Honesty";
import { IconSwap } from "../components/Icons";
import { eventLabel, isTentative, longDate } from "../lib/format";
import { polar } from "../lib/paths";
import { EASE_OUT, EASE_SNAP } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

const RAYS = 28;

/**
 * The reveal: a held breath, a burst of light, then the moment. The person can always
 * choose a different moment; the choice goes back to the host via onChooseDefiningAchievement.
 */
export function DefiningAchievementScene({ slide, anim }: SceneProps<"defining-achievement">) {
  const { moment, headline, story, alternatives } = slide.data;
  const { chooseDefiningAchievement } = usePlayer();
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const firstOptionRef = useRef<HTMLButtonElement>(null);
  useHold(`choose:${slide.id}`, choosing);
  useEffect(() => {
    if (choosing) firstOptionRef.current?.focus({ preventScroll: true });
  }, [choosing]);
  const tentative = isTentative(moment.confidence);
  const T = anim ? 1.4 : 0; // the beat before the reveal

  return (
    <div className="ww-define">
      <svg className="ww-define__rays" viewBox="0 0 400 400" aria-hidden="true">
        <motion.g initial={anim ? { scale: 0, opacity: 0 } : false} animate={{ scale: 1, opacity: 1 }} transition={{ delay: T, duration: 1.2, ease: EASE_OUT }} style={{ transformOrigin: "200px 200px" }}>
          <g className="ww-define__raygroup">
            {Array.from({ length: RAYS }, (_, i) => {
              const a = (i / RAYS) * 360;
              const [x1, y1] = polar(200, 200, 40, a - 2.4);
              const [x2, y2] = polar(200, 200, 40, a + 2.4);
              const [x3, y3] = polar(200, 200, 420, a + 1.2);
              const [x4, y4] = polar(200, 200, 420, a - 1.2);
              return <path key={i} d={`M${x1} ${y1} L${x4} ${y4} L${x3} ${y3} L${x2} ${y2} Z`} className={i % 2 ? "ww-define__ray ww-define__ray--alt" : "ww-define__ray"} />;
            })}
          </g>
        </motion.g>
      </svg>
      <motion.div className="ww-define__pulse" aria-hidden="true" initial={anim ? { scale: 0.2, opacity: 0 } : false} animate={anim ? { scale: [0.2, 1, 0.8, 7], opacity: [0, 1, 1, 0] } : { opacity: 0 }} transition={{ duration: T + 0.6, times: [0, 0.4, 0.75, 1], ease: "easeInOut" }} />
      <div className="ww-define__content">
        <Kicker>{slide.kicker}</Kicker>
        <motion.p className="ww-define__meta" {...enter(anim, T + 0.5, { opacity: 0 })}>
          {eventLabel(moment.type)}, {longDate(moment.date)}
          {moment.projectName ? ` in ${moment.projectName}` : ""}
        </motion.p>
        <motion.h2
          className="ww-define__headline"
          initial={anim ? { scale: 0.5, opacity: 0, filter: "blur(18px)" } : false}
          animate={{ scale: 1, opacity: 1, filter: "blur(0px)" }}
          transition={{ delay: T, duration: 0.9, ease: EASE_SNAP }}
        >
          {headline}
        </motion.h2>
        <motion.p className="ww-define__story" {...enter(anim, T + 0.9)}>
          {story}
        </motion.p>
        {tentative && (
          <motion.div {...enter(anim, T + 1.1, { opacity: 0 })}>
            <TentativeNote confidence={moment.confidence} evidenceIds={evidenceForMoment(moment, slide)} subject={moment.title} />
          </motion.div>
        )}
        {alternatives.length > 0 && (
          <motion.div className="ww-define__choose" data-ww-interactive="" {...enter(anim, T + 1.4, { opacity: 0, y: 10 })}>
            <button
              ref={toggleRef}
              type="button"
              className="ww-btn ww-btn--ghost"
              aria-expanded={choosing}
              aria-controls={choosing ? panelId : undefined}
              onClick={() => setChoosing((c) => !c)}
            >
              <IconSwap />
              <span>{choosing ? "Keep this one" : "Choose a different one"}</span>
            </button>
            <p className="ww-define__status" role="status">
              {chosen ? `Got it. We'll rebuild this around “${alternatives.find((a) => a.eventId === chosen)?.title ?? "your choice"}”.` : ""}
            </p>
          </motion.div>
        )}
      </div>
      <AnimatePresence>
        {choosing && (
          <motion.div
            id={panelId}
            className="ww-define__panel"
            role="dialog"
            aria-label="Choose a different defining moment"
            data-ww-interactive=""
            initial={{ y: "100%" }}
            animate={{ y: "0%" }}
            exit={{ y: "100%" }}
            transition={{ duration: 0.35, ease: EASE_OUT }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setChoosing(false);
                toggleRef.current?.focus();
              }
            }}
          >
            <p className="ww-define__paneltitle">Pick the moment that defined your year</p>
            <ul className="ww-define__options">
              {alternatives.map((a, i) => (
                <li key={a.eventId}>
                  <button
                    type="button"
                    className="ww-define__option"
                    ref={i === 0 ? firstOptionRef : undefined}
                    onClick={() => {
                      chooseDefiningAchievement(a.eventId);
                      setChosen(a.eventId);
                      setChoosing(false);
                      toggleRef.current?.focus();
                    }}
                  >
                    {a.title}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="ww-btn ww-btn--plain" onClick={() => (setChoosing(false), toggleRef.current?.focus())}>
              Keep “{headline}”
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
