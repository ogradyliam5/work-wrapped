import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import type { Evidence } from "@workwrapped/schema";
import { SourceGlyph, IconClose } from "./Icons";
import { longDate } from "../lib/format";
import { EASE_OUT } from "../lib/cx";

const SOURCE_NAME: Record<Evidence["sourceType"], string> = {
  "mail-sent": "Email you sent",
  "mail-received": "Email you received",
  calendar: "Meeting",
  "teams-chat": "Teams chat",
  "teams-channel": "Teams channel",
  files: "File",
  planner: "Planner task",
  todo: "To Do task",
  transcript: "Meeting transcript",
};

const ACCESS_NOTE: Partial<Record<Evidence["accessStatus"], string>> = {
  restricted: "You no longer have access to this item.",
  deleted: "This item has since been deleted.",
  unknown: "We couldn't confirm this item is still available.",
};

/**
 * In-player evidence drawer, shown when the host passes `evidence`. Links are handed to
 * onOpenLink (so MCP/Teams hosts can open them in the user's own context); without a
 * handler they open in a new tab.
 */
export function EvidenceSheet({ ids, evidence, onClose, onOpenLink }: { ids: string[]; evidence: Evidence[]; onClose: () => void; onOpenLink?: (url: string) => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<Element | null>(null);
  useEffect(() => {
    restoreRef.current = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      const el = restoreRef.current;
      if (el instanceof HTMLElement && el.isConnected) el.focus({ preventScroll: true });
    };
  }, []);

  return (
    <motion.div
      className="ww-evidence"
      role="dialog"
      aria-modal="true"
      aria-label="Evidence"
      data-ww-interactive=""
      initial={{ y: "100%" }}
      animate={{ y: "0%" }}
      transition={{ duration: 0.35, ease: EASE_OUT }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="ww-evidence__head">
        <h2 className="ww-evidence__title">The evidence</h2>
        <button ref={closeRef} type="button" className="ww-icon-btn" onClick={onClose} aria-label="Close evidence">
          <IconClose />
        </button>
      </div>
      <EvidenceList ids={ids} evidence={evidence} onOpenLink={onOpenLink} />
    </motion.div>
  );
}

/** The evidence items behind a scene: the body of the evidence sheet and of the desktop side panel. */
export function EvidenceList({ ids, evidence, onOpenLink }: { ids: string[]; evidence: Evidence[]; onOpenLink?: (url: string) => void }) {
  const items = ids.map((id) => evidence.find((e) => e.id === id)).filter((e): e is Evidence => !!e);
  const missing = ids.length - items.length;
  return (
    <>
      <p className="ww-evidence__intro">These are the items this scene was built from. Only you can open them.</p>
      <ul className="ww-evidence__list">
        {items.map((e) => (
          <li key={e.id} className="ww-evidence__item">
            <span className="ww-evidence__icon" aria-hidden="true">
              <SourceGlyph source={e.sourceType} />
            </span>
            <div className="ww-evidence__body">
              <span className="ww-evidence__meta">
                {SOURCE_NAME[e.sourceType]}, {longDate(e.occurredAt)}
              </span>
              <span className="ww-evidence__name">{e.title ?? "Untitled item"}</span>
              {e.excerpt && <q className="ww-evidence__excerpt">{e.excerpt}</q>}
              {ACCESS_NOTE[e.accessStatus] && <span className="ww-evidence__access">{ACCESS_NOTE[e.accessStatus]}</span>}
              {e.link && e.accessStatus === "accessible" && (
                <button type="button" className="ww-chip ww-chip--small" onClick={() => (onOpenLink ? onOpenLink(e.link!) : window.open(e.link, "_blank", "noopener,noreferrer"))}>
                  Open original
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {missing > 0 && (
        <p className="ww-evidence__missing">
          {missing} more {missing === 1 ? "item isn't" : "items aren't"} available to show here.
        </p>
      )}
    </>
  );
}
