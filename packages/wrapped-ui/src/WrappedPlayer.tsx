import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type JSX, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { Evidence, ProcessingMode, SceneKind, WrappedSlide } from "@workwrapped/schema";
import { PlayerContext, usePrefersReducedMotion, type PlayerContextValue } from "./context";
import { SceneRenderer } from "./SceneRenderer";
import { paletteVars } from "./palettes";
import { BrandGlyph } from "./components/Wordmark";
import { EvidenceList, EvidenceSheet } from "./components/EvidenceSheet";
import { FootnoteText } from "./components/Honesty";
import { SidePanel } from "./components/SidePanel";
import { IconChevronLeft, IconChevronRight, IconClose, IconExpand, IconPause, IconPlay, IconReplay, IconShrink } from "./components/Icons";
import { cx, EASE_OUT, EASE_SNAP } from "./lib/cx";
import { useFrame } from "./lib/frame";
import { prepareInIdle } from "./lib/prepare";

export interface WrappedPlayerProps {
  slides: WrappedSlide[];
  evidence?: Evidence[];
  mode?: ProcessingMode;
  initialIndex?: number;
  autoAdvance?: boolean; // default true
  reducedMotion?: boolean; // default: follow prefers-reduced-motion
  embedded?: boolean; // default false
  onExport?: (selectedSlideIds: string[]) => void;
  onChooseDefiningAchievement?: (eventId: string) => void;
  onOpenEvidence?: (evidenceIds: string[]) => void;
  onOpenLink?: (url: string) => void;
  onClose?: () => void;
  onSlideChange?: (index: number, slide: WrappedSlide) => void;
}

/** Auto-advance time per scene, in ms. Data-dense scenes get longer. */
export const SCENE_DURATIONS: Record<SceneKind, number> = {
  intro: 6500,
  "year-in-motion": 7500,
  "meeting-marathon": 7500,
  rhythm: 8000,
  files: 7500,
  circle: 9000,
  connections: 8500,
  "new-connections": 7500,
  "top-projects": 8000,
  "biggest-project": 9000,
  "project-journey": 8500,
  "standout-moments": 9000,
  "problems-solved": 8500,
  impact: 8500,
  recognition: 9000,
  themes: 7500,
  growth: 8000,
  unexpected: 8000,
  "work-style": 8500,
  "milestones-timeline": 9000,
  "defining-achievement": 9000,
  "looking-ahead": 8000,
  summary: 9000,
  share: 9000,
};

type TransitionKind = "push" | "iris" | "rise" | "wipe" | "zoom" | "tilt" | "blackout";

/** How each scene arrives. Varied on purpose so the story has rhythm. */
const ARRIVALS: Record<SceneKind, TransitionKind> = {
  intro: "zoom",
  "year-in-motion": "iris",
  "meeting-marathon": "rise",
  rhythm: "wipe",
  files: "rise",
  circle: "iris",
  connections: "push",
  "new-connections": "tilt",
  "top-projects": "wipe",
  "biggest-project": "zoom",
  "project-journey": "push",
  "standout-moments": "rise",
  "problems-solved": "tilt",
  impact: "iris",
  recognition: "push",
  themes: "zoom",
  growth: "rise",
  unexpected: "tilt",
  "work-style": "iris",
  "milestones-timeline": "wipe",
  "defining-achievement": "blackout",
  "looking-ahead": "rise",
  summary: "zoom",
  share: "push",
};

interface TransitionCustom {
  kind: TransitionKind;
  dir: 1 | -1;
  reduced: boolean;
}

/**
 * Every transform the transitions touch, at rest. Each enter and centre state spells them all
 * out, so when a scene leaves with a different transition than it arrived with, motion already
 * knows its current values and never reads the transform back from the DOM (a forced style and
 * layout pass in the middle of mounting the next scene).
 */
const AT_REST = { x: "0%", y: "0%", scale: 1, rotate: 0 };

const sceneVariants = {
  enter: ({ kind, dir, reduced }: TransitionCustom) => {
    if (reduced) return { opacity: 0, zIndex: 2 };
    const base = { ...AT_REST, zIndex: 2 };
    switch (kind) {
      case "iris":
        return { ...base, clipPath: "circle(0% at 50% 55%)", opacity: 1 };
      case "wipe":
        return { ...base, clipPath: dir > 0 ? "inset(0% 0% 0% 100%)" : "inset(0% 100% 0% 0%)", opacity: 1 };
      case "rise":
        return { ...base, y: dir > 0 ? "100%" : "-100%", opacity: 1 };
      case "zoom":
        return { ...base, scale: 1.25, opacity: 0 };
      case "tilt":
        return { ...base, x: dir > 0 ? "60%" : "-60%", rotate: dir > 0 ? 8 : -8, opacity: 0 };
      case "blackout":
        return { ...base, opacity: 0, scale: 1.04 };
      default:
        return { ...base, x: dir > 0 ? "100%" : "-100%", opacity: 1 };
    }
  },
  center: ({ kind, reduced }: TransitionCustom) => {
    if (reduced) return { opacity: 1, zIndex: 2, transition: { duration: 0.35 } };
    const base = { ...AT_REST, opacity: 1, zIndex: 2 };
    switch (kind) {
      case "iris":
        return { ...base, clipPath: "circle(150% at 50% 55%)", transition: { duration: 0.9, ease: EASE_OUT } };
      case "wipe":
        return { ...base, clipPath: "inset(0% 0% 0% 0%)", transition: { duration: 0.75, ease: EASE_SNAP } };
      case "rise":
        return { ...base, y: "0%", transition: { duration: 0.75, ease: EASE_SNAP } };
      case "zoom":
        return { ...base, scale: 1, transition: { duration: 0.8, ease: EASE_OUT } };
      case "tilt":
        return { ...base, x: "0%", rotate: 0, transition: { duration: 0.75, ease: EASE_SNAP } };
      case "blackout":
        return { ...base, scale: 1, transition: { delay: 0.45, duration: 0.6, ease: EASE_OUT } };
      default:
        return { ...base, x: "0%", transition: { duration: 0.7, ease: EASE_SNAP } };
    }
  },
  exit: ({ kind, dir, reduced }: TransitionCustom) => {
    const base = { zIndex: 1 };
    if (reduced) return { ...base, opacity: 0, transition: { duration: 0.35 } };
    switch (kind) {
      case "push":
        return { ...base, x: dir > 0 ? "-35%" : "35%", opacity: 0.4, transition: { duration: 0.7, ease: EASE_SNAP } };
      case "blackout":
        return { ...base, opacity: 0, scale: 0.96, transition: { duration: 0.45 } };
      case "rise":
        return { ...base, y: dir > 0 ? "-18%" : "18%", opacity: 0.6, transition: { duration: 0.75, ease: EASE_SNAP } };
      default:
        return { ...base, scale: 0.94, opacity: 0.55, transition: { duration: 0.8, ease: EASE_OUT } };
    }
  },
};

/** The backdrop's cross-fade between scene palettes, in seconds (a plain short fade under reduced motion). */
const BACKDROP_FADE = 1.6;
const BACKDROP_FADE_REDUCED = 0.35;

/** How long a scene plays before the next one is warmed up: every entrance choreography is over by then. */
const WARM_AFTER_MS = 4500;
const WARM_STYLE: CSSProperties = { position: "absolute", inset: 0, zIndex: -1, visibility: "hidden", pointerEvents: "none", contain: "strict" };
/** Slides whose scene has been laid out at least once (the caches it fills are browser-wide). */
const warmedSlides = new WeakSet<WrappedSlide>();

/**
 * Lays the upcoming scene's final frame out once, invisibly, while the current scene is at rest,
 * then removes it. A scene's first layout is dominated by one-off work (instancing the variable
 * fonts at each new size, weight and width, shaping its text, compiling its code), so doing it
 * ahead takes that work out of the transition. Only where the browser reports idle time.
 */
function NextSceneWarmer({ next, reduced }: { next: WrappedSlide | undefined; reduced: boolean }) {
  const [warming, setWarming] = useState<WrappedSlide | null>(null);
  useEffect(() => {
    if (!next || warmedSlides.has(next) || typeof window === "undefined" || typeof window.requestIdleCallback !== "function") return;
    let idle: number | undefined;
    const timer = setTimeout(() => {
      idle = window.requestIdleCallback(() => setWarming(next), { timeout: 1000 });
    }, WARM_AFTER_MS);
    return () => {
      clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      setWarming(null);
    };
  }, [next]);
  useEffect(() => {
    if (!warming) return;
    // The scene is laid out in the next frame; remove it in the one after.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        warmedSlides.add(warming);
        setWarming(null);
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [warming]);
  if (!warming) return null;
  return (
    <div className="ww-stage__warm" style={WARM_STYLE} aria-hidden="true" inert>
      <SceneRenderer slide={warming} active={false} reducedMotion={reduced} />
    </div>
  );
}

function isInteractiveTarget(t: EventTarget | null): boolean {
  if (!(t instanceof Element)) return false;
  return !!t.closest('button, a, input, label, select, textarea, summary, [data-ww-interactive], [role="dialog"]');
}

function isTextField(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return true;
  if (t.tagName === "INPUT") {
    const type = (t as HTMLInputElement).type;
    return !["checkbox", "radio", "button", "submit", "reset", "range"].includes(type);
  }
  return false;
}

/**
 * Full-screen story player for WorkWrapped. Mobile-first portrait stage, centred with an
 * ambient backdrop on wider screens; fills its container when `embedded`.
 */
export function WrappedPlayer(props: WrappedPlayerProps): JSX.Element {
  const { slides: rawSlides, evidence, mode, initialIndex = 0, autoAdvance = true, reducedMotion, embedded = false, onExport, onChooseDefiningAchievement, onOpenEvidence, onOpenLink, onClose, onSlideChange } = props;

  const slides = useMemo(
    () =>
      rawSlides
        .map((s, i) => ({ s, i }))
        .sort((a, b) => a.s.order - b.s.order || a.i - b.i)
        .map((x) => x.s),
    [rawSlides],
  );
  const n = slides.length;
  const clampIndex = useCallback((i: number) => Math.max(0, Math.min(n - 1, Number.isFinite(i) ? Math.trunc(i) : 0)), [n]);

  const [index, setIndex] = useState(() => clampIndex(initialIndex));
  const [dir, setDir] = useState<1 | -1>(1);
  const [userPaused, setUserPaused] = useState(false);
  const [pointerHeld, setPointerHeld] = useState(false);
  const [holds, setHolds] = useState<ReadonlySet<string>>(() => new Set());
  const [docHidden, setDocHidden] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const [evidenceIds, setEvidenceIds] = useState<string[] | null>(null);
  /** On wide screens: the slide whose "How we counted" is open in the side panel. */
  const [footnoteFor, setFootnoteFor] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [flash, setFlash] = useState<"pause" | "play" | null>(null);

  const osReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? osReduced;

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const panelId = useId();
  /** Where focus goes back to when the side panel closes: the button that opened it. */
  const panelReturnRef = useRef<Element | null>(null);

  // Keep index valid when the slide list changes underneath us.
  useEffect(() => {
    setIndex((i) => clampIndex(i));
  }, [clampIndex]);

  const slide = slides[Math.min(index, n - 1)];
  const kind = slide?.scene;
  const duration = kind ? SCENE_DURATIONS[kind] : 8000;
  // Desktop frame: "How we counted" and the evidence open in a panel beside the card.
  const frame = useFrame(rootRef, !!slide);
  const evidenceVisible = evidenceIds !== null && !!evidence && evidence.length > 0;
  const footnoteVisible = frame.wide && !!slide && footnoteFor === slide.id && !!slide.footnote?.trim();
  const panelKind = !frame.wide ? null : evidenceVisible ? "evidence" : footnoteVisible ? "footnote" : null;
  const paused = userPaused || pointerHeld || holds.size > 0 || docHidden || evidenceVisible || footnoteVisible;
  const canAuto = autoAdvance && index < n - 1;

  // The panel exists only on wide screens; a footnote left open there doesn't follow to a phone.
  useEffect(() => {
    if (!frame.wide) setFootnoteFor(null);
  }, [frame.wide]);

  const closePanel = useCallback(() => {
    setFootnoteFor(null);
    setEvidenceIds(null);
    const back = panelReturnRef.current;
    panelReturnRef.current = null;
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    else rootRef.current?.focus({ preventScroll: true });
  }, []);
  const footnoteForRef = useRef(footnoteFor);
  footnoteForRef.current = footnoteFor;
  const toggleFootnote = useCallback(
    (slideId: string) => {
      if (footnoteForRef.current === slideId) return closePanel();
      panelReturnRef.current = typeof document !== "undefined" ? document.activeElement : null;
      setEvidenceIds(null);
      setFootnoteFor(slideId);
    },
    [closePanel],
  );

  /* ---------- navigation ---------- */

  const indexRef = useRef(index);
  indexRef.current = index;
  const go = useCallback(
    (to: number) => {
      const target = clampIndex(to);
      const cur = indexRef.current;
      if (target === cur) return;
      indexRef.current = target;
      setDir(target > cur ? 1 : -1);
      setIndex(target);
      setEvidenceIds(null);
      setFootnoteFor(null);
      panelReturnRef.current = null;
      // Don't strand keyboard focus inside a scene, or a panel, that's about to leave.
      const active = typeof document !== "undefined" ? document.activeElement : null;
      if (active && (stageRef.current?.contains(active) || active.closest(".ww-panelslot"))) rootRef.current?.focus({ preventScroll: true });
    },
    [clampIndex],
  );
  const next = useCallback(() => go(indexRef.current + 1), [go]);
  const prev = useCallback(() => go(indexRef.current - 1), [go]);
  const userPausedRef = useRef(userPaused);
  userPausedRef.current = userPaused;
  const togglePause = useCallback(() => {
    const nextPaused = !userPausedRef.current;
    userPausedRef.current = nextPaused;
    setUserPaused(nextPaused);
    setFlash(nextPaused ? "pause" : "play");
  }, []);
  const replay = useCallback(() => {
    setReplayKey((k) => k + 1);
    setUserPaused(false);
  }, []);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 700);
    return () => clearTimeout(t);
  }, [flash]);

  /* ---------- precompute the neighbouring scenes ---------- */

  // Heavy per-slide work (the collaboration network's force layout) runs in idle time once the
  // current scene's entrance has played, so the next transition only has to mount and paint.
  useEffect(() => prepareInIdle([slides[index + 1], slides[index - 1]], 900), [index, slides]);

  /* ---------- slide change notification ---------- */

  const onSlideChangeRef = useRef(onSlideChange);
  onSlideChangeRef.current = onSlideChange;
  useEffect(() => {
    const s = slides[index];
    if (s) onSlideChangeRef.current?.(index, s);
  }, [index, slides]);

  /* ---------- auto-advance timer ---------- */

  const progress = useRef({ key: "", elapsed: 0 });
  const timerKey = `${index}:${replayKey}:${slide?.id ?? ""}`;
  useEffect(() => {
    if (progress.current.key !== timerKey) progress.current = { key: timerKey, elapsed: 0 };
    const bar = barRef.current;
    if (!canAuto) {
      if (bar) bar.style.transform = "scaleX(1)";
      return;
    }
    if (bar) bar.style.transform = `scaleX(${Math.min(1, progress.current.elapsed / duration)})`;
    if (paused) return;
    const startedAt = performance.now() - progress.current.elapsed;
    const remaining = Math.max(0, duration - progress.current.elapsed);
    let raf = 0;
    let fillAnimation: Animation | undefined;
    if (bar && typeof bar.animate === "function") {
      // A compositor animation: no per-frame main-thread work, and the bar keeps moving
      // smoothly even while the next scene is being built.
      fillAnimation = bar.animate([{ transform: `scaleX(${Math.min(1, progress.current.elapsed / duration)})` }, { transform: "scaleX(1)" }], { duration: remaining, easing: "linear", fill: "forwards" });
    } else {
      const paint = () => {
        const e = performance.now() - startedAt;
        if (bar) bar.style.transform = `scaleX(${Math.min(1, e / duration)})`;
        raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(paint) : 0;
      };
      paint();
    }
    const timeout = setTimeout(() => go(indexRef.current + 1), remaining);
    return () => {
      if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
      fillAnimation?.cancel();
      clearTimeout(timeout);
      if (progress.current.key === timerKey) progress.current.elapsed = Math.min(duration, performance.now() - startedAt);
    };
  }, [timerKey, canAuto, paused, duration, go]);

  /* ---------- page visibility ---------- */

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setDocHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  /* ---------- keyboard ---------- */

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const handleKey = useCallback(
    (e: KeyboardEvent | ReactKeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target;
      if (isTextField(target)) return;
      switch (e.key) {
        case "ArrowRight":
        case "PageDown":
          e.preventDefault();
          next();
          break;
        case "ArrowLeft":
        case "PageUp":
          e.preventDefault();
          prev();
          break;
        case " ":
        case "Spacebar": {
          if (target instanceof Element && target.closest("button, a, input, label, select, summary")) return;
          e.preventDefault();
          togglePause();
          break;
        }
        case "Home":
          e.preventDefault();
          go(0);
          break;
        case "End":
          e.preventDefault();
          go(n - 1);
          break;
        case "Escape":
          if (panelKind) {
            e.preventDefault();
            closePanel();
            return;
          }
          if (evidenceIds !== null) {
            e.preventDefault();
            setEvidenceIds(null);
            return;
          }
          if (onCloseRef.current) {
            e.preventDefault();
            onCloseRef.current();
          }
          break;
        default:
          break;
      }
    },
    [next, prev, togglePause, go, n, evidenceIds, panelKind, closePanel],
  );
  const handleKeyRef = useRef(handleKey);
  handleKeyRef.current = handleKey;

  useEffect(() => {
    if (embedded || typeof window === "undefined") return;
    const listener = (e: KeyboardEvent) => handleKeyRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [embedded]);

  /* ---------- focus ---------- */

  useEffect(() => {
    if (!embedded) rootRef.current?.focus({ preventScroll: true });
  }, [embedded]);

  /* ---------- fullscreen ---------- */

  const canFullscreen = !embedded && typeof document !== "undefined" && !!document.fullscreenEnabled;
  useEffect(() => {
    if (!canFullscreen) return;
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, [canFullscreen]);
  const toggleFullscreen = useCallback(() => {
    if (!canFullscreen) return;
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    else void rootRef.current?.requestFullscreen?.().catch(() => {});
  }, [canFullscreen]);

  /* ---------- pointer: tap thirds, swipe, hold to pause ---------- */

  const ptr = useRef<{ id: number; x: number; y: number; moved: boolean; held: boolean; timer: ReturnType<typeof setTimeout> } | null>(null);
  const clearPtr = () => {
    const p = ptr.current;
    if (p) clearTimeout(p.timer);
    ptr.current = null;
    return p;
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isInteractiveTarget(e.target)) return;
    clearPtr();
    const timer = setTimeout(() => {
      if (ptr.current) {
        ptr.current.held = true;
        setPointerHeld(true);
      }
    }, 240);
    ptr.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, held: false, timer };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = ptr.current;
    if (!p || p.id !== e.pointerId) return;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) {
      p.moved = true;
      if (!p.held) clearTimeout(p.timer);
    }
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = ptr.current;
    if (!p || p.id !== e.pointerId) return;
    clearPtr();
    if (p.held) {
      setPointerHeld(false);
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) next();
      else prev();
      return;
    }
    if (p.moved) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const rel = (e.clientX - rect.left) / rect.width;
    if (rel < 1 / 3) prev();
    else if (rel > 2 / 3) next();
    else togglePause();
  };
  const onPointerCancel = () => {
    const p = clearPtr();
    if (p?.held) setPointerHeld(false);
  };

  /* ---------- context for scenes ---------- */

  const hold = useCallback((key: string, on: boolean) => {
    setHolds((prevHolds) => {
      if (on === prevHolds.has(key)) return prevHolds;
      const nextHolds = new Set(prevHolds);
      if (on) nextHolds.add(key);
      else nextHolds.delete(key);
      return nextHolds;
    });
  }, []);
  const cbs = useRef({ onExport, onChooseDefiningAchievement, onOpenEvidence });
  cbs.current = { onExport, onChooseDefiningAchievement, onOpenEvidence };
  const hasEvidence = !!evidence && evidence.length > 0;
  const ctx = useMemo<PlayerContextValue>(
    () => ({
      inPlayer: true,
      reducedMotion: reduced,
      mode,
      slides,
      evidence,
      hold,
      openEvidence: (ids) => {
        cbs.current.onOpenEvidence?.(ids);
        if (!hasEvidence) return;
        panelReturnRef.current = typeof document !== "undefined" ? document.activeElement : null;
        setFootnoteFor(null);
        setEvidenceIds(ids);
      },
      exportSlides: (ids) => cbs.current.onExport?.(ids),
      chooseDefiningAchievement: (id) => cbs.current.onChooseDefiningAchievement?.(id),
      footnotePanel: frame.wide ? { openSlideId: footnoteFor, panelId, toggle: toggleFootnote } : undefined,
    }),
    [reduced, mode, slides, evidence, hold, hasEvidence, frame.wide, footnoteFor, panelId, toggleFootnote],
  );

  if (!slide) {
    return (
      <div className={cx("ww-root", embedded && "ww-root--embedded")} ref={rootRef} tabIndex={-1}>
        <p className="ww-empty">Your story isn't ready yet.</p>
      </div>
    );
  }

  const custom: TransitionCustom = { kind: ARRIVALS[slide.scene] ?? "push", dir, reduced };
  const position = `${index + 1} of ${n}`;
  const rootStyle = paletteVars(slide.palette) as CSSProperties;
  const fade = reduced ? BACKDROP_FADE_REDUCED : BACKDROP_FADE;

  return (
    <PlayerContext.Provider value={ctx}>
      <div
        ref={rootRef}
        className={cx("ww-root", embedded && "ww-root--embedded", reduced && "ww-reduced", paused && "ww-paused", isFullscreen && "ww-root--fullscreen", panelKind && "ww-root--panel")}
        tabIndex={-1}
        role="region"
        aria-roledescription="story"
        aria-label="Your WorkWrapped story"
        onKeyDown={embedded ? (e) => handleKey(e) : undefined}
        style={frame.wide ? ({ ...rootStyle, "--ww-panel-w": `${frame.panelWidth}px` } as CSSProperties) : rootStyle}
        data-index={index}
        data-paused={paused ? "true" : "false"}
      >
        {/* The backdrop takes each scene's palette. The new one fades in over the old, which
            stays until it is covered, so the change never dips through black. */}
        <div className="ww-backdrop" aria-hidden="true">
          <AnimatePresence initial={false}>
            <motion.div
              key={slide.palette}
              className={`ww-ambient ww-ambient--${slide.palette}`}
              style={paletteVars(slide.palette) as CSSProperties}
              initial={{ opacity: 0, zIndex: 1 }}
              animate={{ opacity: 1, zIndex: 1, transition: { duration: fade, ease: "easeInOut" } }}
              exit={{ opacity: 0, zIndex: 0, transition: { delay: fade, duration: 0.1 } }}
            >
              <span className="ww-ambient__glow ww-ambient__glow--a" />
              <span className="ww-ambient__glow ww-ambient__glow--b" />
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="ww-aside" aria-hidden="true">
          <span className="ww-aside__brand">
            <BrandGlyph /> WorkWrapped
          </span>
          <span className="ww-aside__hint">
            <span>
              <kbd>←</kbd> <kbd>→</kbd> move
            </span>{" "}
            <span>
              <kbd>Space</kbd> pause
            </span>{" "}
            {onClose || panelKind ? (
              <span>
                <kbd>Esc</kbd> close
              </span>
            ) : null}
          </span>
        </div>

        <div className="ww-stagewrap">
          <button type="button" className="ww-side ww-side--prev" onClick={prev} disabled={index === 0} aria-label="Previous scene">
            <IconChevronLeft />
          </button>
          <div
            ref={stageRef}
            className="ww-stage"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onPointerLeave={(e) => {
              if (ptr.current && e.pointerType === "mouse") onPointerCancel();
            }}
            onContextMenu={(e) => {
              if (!isInteractiveTarget(e.target)) e.preventDefault();
            }}
          >
            <AnimatePresence initial={false} custom={custom}>
              <motion.div
                key={`${slide.id}:${replayKey}`}
                className="ww-stage__scene"
                custom={custom}
                variants={sceneVariants}
                initial="enter"
                animate="center"
                exit="exit"
                data-ww-active="true"
              >
                <SceneRenderer slide={slide} active reducedMotion={reduced} />
              </motion.div>
            </AnimatePresence>
            <NextSceneWarmer next={slides[index + 1]} reduced={reduced} />

            <div className="ww-chrome" data-ww-interactive="">
              <div className="ww-progress" aria-hidden="true">
                {slides.map((s, i) => (
                  <span key={s.id} className="ww-progress__seg">
                    <span
                      className="ww-progress__fill"
                      ref={i === index ? barRef : undefined}
                      style={{ transform: i < index ? "scaleX(1)" : i > index ? "scaleX(0)" : canAuto ? undefined : "scaleX(1)" }}
                    />
                  </span>
                ))}
              </div>
              <div className="ww-topbar">
                <span className="ww-topbar__pos" aria-hidden="true">
                  <BrandGlyph />
                  <span>{position}</span>
                </span>
                <div className="ww-topbar__actions">
                  <button type="button" className="ww-icon-btn" onClick={togglePause} aria-pressed={userPaused} aria-label={userPaused ? "Play" : "Pause"} title={userPaused ? "Play (Space)" : "Pause (Space)"}>
                    {userPaused ? <IconPlay /> : <IconPause />}
                  </button>
                  <button type="button" className="ww-icon-btn" onClick={replay} aria-label="Replay this scene" title="Replay this scene">
                    <IconReplay />
                  </button>
                  {canFullscreen && (
                    <button type="button" className="ww-icon-btn" onClick={toggleFullscreen} aria-label={isFullscreen ? "Exit full screen" : "Full screen"} title={isFullscreen ? "Exit full screen" : "Full screen"}>
                      {isFullscreen ? <IconShrink /> : <IconExpand />}
                    </button>
                  )}
                  {onClose && (
                    <button type="button" className="ww-icon-btn" onClick={() => onClose()} aria-label="Close" title="Close (Esc)">
                      <IconClose />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <AnimatePresence>
              {flash && (
                <motion.span
                  key={flash}
                  className="ww-flash"
                  aria-hidden="true"
                  initial={{ opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 1.3 }}
                  transition={{ duration: 0.25 }}
                >
                  {flash === "pause" ? <IconPause /> : <IconPlay />}
                </motion.span>
              )}
            </AnimatePresence>

            {evidenceVisible && evidence && !frame.wide && <EvidenceSheet ids={evidenceIds ?? []} evidence={evidence} onClose={() => setEvidenceIds(null)} onOpenLink={onOpenLink} />}
          </div>
          <button type="button" className="ww-side ww-side--next" onClick={next} disabled={index >= n - 1} aria-label="Next scene">
            <IconChevronRight />
          </button>
          <AnimatePresence>
            {panelKind && (
              <SidePanel
                key="panel"
                id={panelId}
                title={panelKind === "evidence" ? "The evidence" : "How we counted"}
                closeLabel={panelKind === "evidence" ? "Close the evidence" : "Close How we counted"}
                tone={panelKind}
                width={frame.panelWidth}
                reduced={reduced}
                onClose={closePanel}
              >
                {panelKind === "evidence" && evidence ? <EvidenceList ids={evidenceIds ?? []} evidence={evidence} onOpenLink={onOpenLink} /> : <FootnoteText slide={slide} />}
              </SidePanel>
            )}
          </AnimatePresence>
        </div>

        <div className="ww-sr" aria-live="polite" aria-atomic="true">
          {`${position}: ${slide.headline}`}
        </div>
      </div>
    </PlayerContext.Provider>
  );
}
