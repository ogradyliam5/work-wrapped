import { useEffect, useState, type RefObject } from "react";

/** The stylesheet's desktop block: `@container ww-root (min-width: 1000px) and (min-aspect-ratio: 1 / 1)`. */
export const WIDE_MIN_WIDTH = 1000;

export interface Frame {
  /** The player has a desktop-sized frame, where panels open beside the card. */
  wide: boolean;
  /** The side panel's width there, in px. */
  panelWidth: number;
}

const NARROW: Frame = { wide: false, panelWidth: 0 };

/** Matches the desktop container query; the panel is about 28% of the frame, 300 to 400px. */
export function frameFor(width: number, height: number): Frame {
  if (!(width >= WIDE_MIN_WIDTH && width >= height)) return NARROW;
  return { wide: true, panelWidth: Math.round(Math.min(400, Math.max(300, width * 0.28))) };
}

/**
 * Watches the player's root (its `ww-root` size container) and reports whether it is in the
 * desktop layout. Narrow until measured, and where ResizeObserver is missing.
 */
export function useFrame(ref: RefObject<HTMLElement | null>, key: unknown): Frame {
  const [frame, setFrame] = useState<Frame>(NARROW);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect;
      if (!box) return;
      const next = frameFor(box.width, box.height);
      setFrame((cur) => (cur.wide === next.wide && cur.panelWidth === next.panelWidth ? cur : next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, key]);
  return frame;
}
