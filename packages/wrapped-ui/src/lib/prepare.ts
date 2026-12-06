import type { WrappedSlide } from "@workwrapped/schema";
import { pendingNetworkLayout } from "./force";

/** A unit of work a scene would otherwise do synchronously while it mounts. */
interface PrepareJob {
  /** Does a small slice of work; returns true when finished. */
  step(): boolean;
}

/**
 * Work a slide's scene needs before its first frame, as a resumable job (undefined when the scene
 * has nothing heavy to precompute; a finished job completes on its first step). Results are
 * memoised where the scene reads them, so a scene that mounts mid-way finishes the remaining work.
 */
export function prepareSlide(slide: WrappedSlide | undefined): PrepareJob | undefined {
  if (!slide) return undefined;
  switch (slide.scene) {
    case "circle": {
      const { nodes, edges, communities } = slide.data;
      return pendingNetworkLayout(
        nodes,
        edges,
        communities.map((c) => c.id),
        1000,
      );
    }
    default:
      return undefined;
  }
}

/**
 * Prepares the given slides in idle time, a few milliseconds per idle period, starting after
 * `delayMs` (so a scene's own entrance plays first). Returns a cancel function; cancelled work
 * keeps its progress and is finished by whoever needs it next.
 */
export function prepareInIdle(slides: Array<WrappedSlide | undefined>, delayMs = 0): () => void {
  if (typeof window === "undefined") return () => {};
  const jobs = slides.map(prepareSlide).filter((j): j is PrepareJob => !!j);
  if (jobs.length === 0) return () => {};
  const ric = typeof window.requestIdleCallback === "function" ? window.requestIdleCallback.bind(window) : undefined;
  let cancelled = false;
  let idleHandle: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = (deadline?: IdleDeadline) => {
    idleHandle = undefined;
    timer = undefined;
    if (cancelled) return;
    const budget = deadline ? Math.min(10, Math.max(2, deadline.timeRemaining())) : 6;
    const until = performance.now() + budget;
    do {
      if (jobs[0]!.step()) jobs.shift();
    } while (jobs.length > 0 && performance.now() < until);
    if (jobs.length > 0) schedule();
  };
  const schedule = () => {
    if (ric) idleHandle = ric(run, { timeout: 1500 });
    else timer = setTimeout(run, 32);
  };
  timer = setTimeout(schedule, delayMs);

  return () => {
    cancelled = true;
    if (timer !== undefined) clearTimeout(timer);
    if (idleHandle !== undefined) window.cancelIdleCallback?.(idleHandle);
  };
}
