import type { SceneKind, WrappedSlide } from "@workwrapped/schema";
import type { ShareOption } from "./types";

export const SCENE_LABELS: Record<SceneKind, string> = {
  intro: "Intro",
  "year-in-motion": "Your year in motion",
  "meeting-marathon": "Meeting marathon",
  rhythm: "Your rhythm",
  files: "Your files",
  circle: "Your circle",
  connections: "Your regular collaborators",
  "new-connections": "New connections",
  "top-projects": "Top projects",
  "biggest-project": "Biggest project",
  "project-journey": "Project journey",
  "standout-moments": "Standout moments",
  "problems-solved": "Problems solved",
  impact: "Impact",
  recognition: "Recognition",
  themes: "Themes",
  growth: "Growth",
  unexpected: "The unexpected",
  "work-style": "Work style",
  "milestones-timeline": "Timeline",
  "defining-achievement": "Defining achievement",
  "looking-ahead": "Looking ahead",
  summary: "Summary card",
  share: "Share",
};

/** Pre-selected for sharing: about the user's own work, no colleague names. */
const DEFAULT_SELECTED = new Set<SceneKind>(["summary", "defining-achievement", "work-style", "top-projects", "year-in-motion"]);
/** Never offered: not meaningful as a card. */
const NEVER = new Set<SceneKind>(["intro", "share"]);

/**
 * Share options for the share scene. Only slides marked shareable are offered. Nothing that
 * names colleagues is pre-selected; the user always chooses.
 */
export function planShareOptions(slides: readonly WrappedSlide[]): ShareOption[] {
  return slides
    .filter((s) => !NEVER.has(s.scene) && s.shareable !== false)
    .map((s) => ({ slideId: s.id, label: SCENE_LABELS[s.scene], defaultSelected: DEFAULT_SELECTED.has(s.scene) }));
}
