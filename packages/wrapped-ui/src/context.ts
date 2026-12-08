import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import type { Evidence, ProcessingMode, WrappedSlide } from "@workwrapped/schema";

/**
 * Everything a scene may need from its host player. SceneRenderer works without a
 * player: every callback falls back to a no-op and reduced motion follows the OS.
 */
export interface PlayerContextValue {
  inPlayer: boolean;
  reducedMotion: boolean | undefined;
  mode: ProcessingMode | undefined;
  slides: WrappedSlide[];
  evidence: Evidence[] | undefined;
  /** Pause/resume auto-advance while a scene is being interacted with. */
  hold: (key: string, on: boolean) => void;
  openEvidence: (evidenceIds: string[]) => void;
  exportSlides: (selectedSlideIds: string[]) => void;
  chooseDefiningAchievement: (eventId: string) => void;
  /**
   * Set by the player on wide screens, where "How we counted" opens in a panel beside the card
   * instead of inside the scene. Absent elsewhere: the scene shows its own footnote.
   */
  footnotePanel?: FootnotePanel;
}

export interface FootnotePanel {
  /** The slide whose footnote the panel is showing, if it is open. */
  openSlideId: string | null;
  /** The panel's element id, for the trigger's aria-controls. */
  panelId: string;
  toggle: (slideId: string) => void;
}

const noop = () => {};

export const PlayerContext = createContext<PlayerContextValue>({
  inPlayer: false,
  reducedMotion: undefined,
  mode: undefined,
  slides: [],
  evidence: undefined,
  hold: noop,
  openEvidence: noop,
  exportSlides: noop,
  chooseDefiningAchievement: noop,
});

export const usePlayer = () => useContext(PlayerContext);

/* ---------- prefers-reduced-motion ---------- */

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(cb: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return noop;
  const mql = window.matchMedia(QUERY);
  mql.addEventListener?.("change", cb);
  return () => mql.removeEventListener?.("change", cb);
}

function snapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(QUERY).matches;
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** Resolve reduced motion: explicit prop > player prop > OS preference. */
export function useReducedMotionPref(explicit?: boolean): boolean {
  const os = usePrefersReducedMotion();
  const { reducedMotion } = usePlayer();
  return explicit ?? reducedMotion ?? os;
}

/** Hold auto-advance while `on` is true (e.g. a panel is open). */
export function useHold(key: string, on: boolean): void {
  const { hold } = usePlayer();
  useEffect(() => {
    hold(key, on);
    return () => hold(key, false);
  }, [hold, key, on]);
}
