import { useId, useState } from "react";
import type { ConfidenceState, WrappedSlide } from "@workwrapped/schema";
import { AnimatePresence, motion } from "motion/react";
import { useHold, usePlayer } from "../context";
import { confidenceNote, provenanceBadges } from "../lib/format";
import { cx } from "../lib/cx";
import { IconCount, IconEvidence } from "./Icons";

/**
 * MomentItem has no evidence ids of its own in the current contract, so a moment points
 * at its slide's evidence. If a future contract adds `evidenceIds` to moments, use them.
 */
export function evidenceForMoment(moment: object, slide: WrappedSlide): string[] {
  const own = (moment as { evidenceIds?: unknown }).evidenceIds;
  if (Array.isArray(own) && own.length > 0 && own.every((x) => typeof x === "string")) return own as string[];
  return slide.evidenceIds;
}

/** Visible marker for moments we're not sure about. Rendered inline with the moment. */
export function TentativeNote({ confidence, evidenceIds, subject, className }: { confidence: ConfidenceState; evidenceIds: string[]; subject: string; className?: string }) {
  const { openEvidence } = usePlayer();
  const note = confidenceNote(confidence);
  if (!note) return null;
  return (
    <span className={cx("ww-tentative", `ww-tentative--${confidence}`, className)}>
      <span className="ww-tentative__mark" aria-hidden="true">
        ?
      </span>
      <span className="ww-tentative__text">{note}</span>
      {evidenceIds.length > 0 && (
        <button type="button" className="ww-chip ww-chip--small" onClick={() => openEvidence(evidenceIds)} aria-label={`Check the evidence for ${subject}`}>
          <IconEvidence />
          <span>Evidence</span>
        </button>
      )}
    </span>
  );
}

/**
 * Scene footer: "How we counted" toggle (when a footnote exists) and a slide-level
 * evidence button. The footnote panel also explains any provenance badge.
 */
export function SceneFoot({ slide }: { slide: WrappedSlide }) {
  const [open, setOpen] = useState(false);
  const { openEvidence } = usePlayer();
  const panelId = useId();
  useHold(`footnote:${slide.id}`, open);
  const badges = provenanceBadges(slide.provenance);
  const hasFootnote = !!slide.footnote?.trim();
  if (!hasFootnote && slide.evidenceIds.length === 0) return null;

  return (
    <div className="ww-foot" data-ww-interactive="">
      <AnimatePresence>
        {open && hasFootnote && (
          <motion.div
            id={panelId}
            className="ww-footnote"
            role="region"
            aria-label="How we counted"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.25 }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                e.preventDefault();
                setOpen(false);
              }
            }}
          >
            <p className="ww-footnote__title">How we counted</p>
            <p className="ww-footnote__body">{slide.footnote}</p>
            {badges.map((b) => (
              <p key={b.key} className="ww-footnote__prov">
                <strong>{b.label}.</strong> {b.description}
              </p>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="ww-foot__row">
        {hasFootnote && (
          <button
            type="button"
            className={cx("ww-chip", open && "ww-chip--on")}
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            onClick={() => setOpen((o) => !o)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && open) {
                e.stopPropagation();
                e.preventDefault();
                setOpen(false);
              }
            }}
          >
            <IconCount />
            <span>{open ? "Hide" : "How we counted"}</span>
          </button>
        )}
        {slide.evidenceIds.length > 0 && (
          <button type="button" className="ww-chip" onClick={() => openEvidence(slide.evidenceIds)} aria-label={`See the evidence (${slide.evidenceIds.length} items)`}>
            <IconEvidence />
            <span>Evidence</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** Badges for AI-assisted or user-edited content, pinned to the top-right of the scene. */
export function ProvenanceBadges({ slide }: { slide: WrappedSlide }) {
  const badges = provenanceBadges(slide.provenance);
  if (badges.length === 0) return null;
  return (
    <div className="ww-prov">
      {badges.map((b) => (
        <span key={b.key} className={`ww-badge ww-badge--${b.key}`} title={b.description}>
          <span className="ww-badge__dot" aria-hidden="true" />
          {b.label}
          <span className="ww-sr">{`. ${b.description}`}</span>
        </span>
      ))}
    </div>
  );
}
