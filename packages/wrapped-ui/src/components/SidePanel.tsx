import { useEffect, useId, useRef, type ReactNode } from "react";
import { motion, useIsPresent } from "motion/react";
import { IconClose } from "./Icons";
import { cx, EASE_OUT } from "../lib/cx";

/**
 * The desktop panel beside the story card, for "How we counted" and the evidence. A region named
 * by a visually hidden heading; focus moves to its close button when it opens, and Esc closes it.
 * Its column opens from zero width, so the card glides aside instead of jumping (a plain fade
 * under reduced motion). While it leaves it is hidden from assistive technology and inert.
 */
export function SidePanel({ id, title, closeLabel, tone, width, reduced, onClose, children }: { id: string; title: string; closeLabel: string; tone: "footnote" | "evidence"; width: number; reduced: boolean; onClose: () => void; children: ReactNode }) {
  const headingId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const present = useIsPresent();
  // Into the panel when it opens, and again when it switches between the footnote and the evidence.
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, [title]);
  const shut = reduced ? { width, opacity: 0 } : { width: 0, opacity: 0 };
  return (
    <motion.div
      className="ww-panelslot"
      initial={shut}
      animate={{ width, opacity: 1 }}
      exit={shut}
      transition={{ duration: reduced ? 0.2 : 0.4, ease: EASE_OUT }}
      aria-hidden={present ? undefined : true}
      inert={!present}
    >
      <section
        id={id}
        className={cx("ww-panel", `ww-panel--${tone}`)}
        style={{ width }}
        aria-labelledby={headingId}
        data-ww-interactive=""
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <h2 id={headingId} className="ww-sr">
          {title}
        </h2>
        <div className="ww-panel__head">
          <p className="ww-panel__title" aria-hidden="true">
            {title}
          </p>
          <button ref={closeRef} type="button" className="ww-icon-btn" onClick={onClose} aria-label={closeLabel} title={`${closeLabel} (Esc)`}>
            <IconClose />
          </button>
        </div>
        <div className="ww-panel__body">{children}</div>
      </section>
    </motion.div>
  );
}
