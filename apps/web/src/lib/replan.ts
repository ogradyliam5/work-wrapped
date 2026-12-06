import { planSlides } from "@workwrapped/story";
import type { WrappedReport } from "@workwrapped/schema";

/**
 * Re-plans the story after an edit. Kept apart from engine.ts so the player and the report hub
 * only load the story planner, not analytics, Graph acquisition or the demo generator.
 */
export function replan(report: WrappedReport): WrappedReport {
  return { ...report, slides: planSlides(report), updatedAt: new Date().toISOString() };
}
