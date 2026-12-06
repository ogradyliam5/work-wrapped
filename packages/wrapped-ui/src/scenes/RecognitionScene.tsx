import { motion } from "motion/react";
import { evidenceForMoment, TentativeNote } from "../components/Honesty";
import { isTentative, shortDate } from "../lib/format";
import { cx, EASE_SNAP } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

function QuoteMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 90" aria-hidden="true">
      <path d="M8 88V52C8 22 22 6 50 2l4 14C38 22 32 32 32 46h20v42zM68 88V52C68 22 82 6 110 2l4 14C98 22 92 32 92 46h20v42z" />
    </svg>
  );
}

/** Their words, set large. Quotes are shown as written, with who said it and when. */
export function RecognitionScene({ slide, anim }: SceneProps<"recognition">) {
  const items = slide.data.items.slice(0, 3);
  const [lead, ...rest] = items;
  return (
    <div className="ww-recog">
      <div className="ww-recog__head">
        <Kicker>{slide.kicker}</Kicker>
        <motion.h2 className="ww-recog__headline" {...enter(anim, 0.1)}>
          {slide.headline}
        </motion.h2>
      </div>
      {lead && (
        <motion.figure className={cx("ww-recog__lead", isTentative(lead.confidence) && "ww-recog--tentative")} {...enter(anim, 0.3, { opacity: 0 })}>
          <motion.span className="ww-recog__markwrap" initial={anim ? { scale: 0, rotate: -30 } : false} animate={{ scale: 1, rotate: 0 }} transition={{ delay: 0.4, type: "spring", stiffness: 200, damping: 14 }}>
            <QuoteMark className="ww-recog__mark" />
          </motion.span>
          <blockquote className="ww-recog__quote">
            <QuoteWords text={lead.quote ?? lead.title} anim={anim} />
          </blockquote>
          <motion.figcaption className="ww-recog__from" {...enter(anim, 2.2, { opacity: 0, y: 10 })}>
            <span className="ww-recog__who">{lead.from ?? "A colleague"}</span>
            <span className="ww-recog__when">{shortDate(lead.date)}</span>
          </motion.figcaption>
          {isTentative(lead.confidence) && <TentativeNote confidence={lead.confidence} evidenceIds={evidenceForMoment(lead, slide)} subject={lead.title} />}
        </motion.figure>
      )}
      {rest.map((it, i) => (
        <motion.figure key={it.eventId} className={cx("ww-recog__more", isTentative(it.confidence) && "ww-recog--tentative")} {...enter(anim, 2.6 + i * 0.3, { opacity: 0, y: 20 })}>
          <blockquote className="ww-recog__smallquote">{it.quote ?? it.title}</blockquote>
          <figcaption className="ww-recog__from ww-recog__from--small">
            <span className="ww-recog__who">{it.from ?? "A colleague"}</span>
            <span className="ww-recog__when">{shortDate(it.date)}</span>
          </figcaption>
          {isTentative(it.confidence) && <TentativeNote confidence={it.confidence} evidenceIds={evidenceForMoment(it, slide)} subject={it.title} />}
        </motion.figure>
      ))}
    </div>
  );
}

function QuoteWords({ text, anim }: { text: string; anim: boolean }) {
  const words = text.split(/\s+/);
  return (
    <>
      <span className="ww-sr">{text}</span>
      <span aria-hidden="true">
        {words.map((w, i) => (
          <motion.span
            key={i}
            className="ww-recog__word"
            initial={anim ? { opacity: 0.12, filter: "blur(6px)" } : false}
            animate={{ opacity: 1, filter: "blur(0px)" }}
            transition={{ delay: 0.7 + i * 0.07, duration: 0.5, ease: EASE_SNAP }}
          >
            {w}{" "}
          </motion.span>
        ))}
      </span>
    </>
  );
}
