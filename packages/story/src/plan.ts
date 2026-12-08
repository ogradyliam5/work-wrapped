import type { Archetype, Provenance, SceneKind, WrappedReport, WrappedSlide } from "@workwrapped/schema";
import { PROVIDER_PROVENANCE, SCENE_ORDER, stableId } from "@workwrapped/schema";
import { archetypeFromContext } from "./archetype";
import { buildContext, type PlanContext } from "./context";
import { allocateMoments } from "./moments";
import { assignPalettes, signaturePalette } from "./palettes";
import { meetingMarathon, rhythm, yearInMotion } from "./scenes/activity";
import { intro, lookingAheadScene, share, summary, workStyle } from "./scenes/bookends";
import { filesScene } from "./scenes/files";
import type { SceneEnv } from "./scenes/env";
import {
  definingAchievement,
  growth,
  impact,
  milestonesTimeline,
  problemsSolved,
  recognition,
  standoutMoments,
  unexpected,
} from "./scenes/moments";
import { circle, connections, newConnections } from "./scenes/people";
import { biggestProject, projectJourney, themes, topProjects } from "./scenes/projects";
import type { PlanOptions, SlideDraft } from "./types";

/** Scenes that every story has, whatever the data. */
export const MANDATORY_SCENES: readonly SceneKind[] = ["intro", "summary", "share"];

/** When maxScenes forces a cut, optional scenes are dropped in this order (first = dropped first). */
export const DROP_ORDER: readonly SceneKind[] = [
  "unexpected",
  "project-journey",
  "looking-ahead",
  "milestones-timeline",
  "growth",
  "problems-solved",
  "themes",
  "rhythm",
  "files",
  "new-connections",
  "connections",
  "recognition",
  "impact",
  "meeting-marathon",
  "work-style",
  "biggest-project",
  "standout-moments",
  "circle",
  "top-projects",
  "year-in-motion",
  "defining-achievement",
];

type Builder = (env: SceneEnv) => SlideDraft | undefined;

const BUILDERS: Partial<Record<SceneKind, Builder>> = {
  intro,
  "year-in-motion": yearInMotion,
  "meeting-marathon": meetingMarathon,
  rhythm,
  files: filesScene,
  circle,
  connections,
  "new-connections": newConnections,
  "top-projects": topProjects,
  "biggest-project": biggestProject,
  "project-journey": projectJourney,
  "standout-moments": standoutMoments,
  "problems-solved": problemsSolved,
  impact,
  recognition,
  themes,
  growth,
  unexpected,
  "work-style": workStyle,
  "milestones-timeline": milestonesTimeline,
  "defining-achievement": definingAchievement,
  "looking-ahead": lookingAheadScene,
  summary,
};

/** Provenance for an archetype that arrived via a validated AI patch. */
function narrativeArchetypeProvenance(ctx: PlanContext): Provenance[] {
  const ai = ctx.report.providersApplied.map((p) => PROVIDER_PROVENANCE[p]).filter((p) => p === "premium-ai" || p === "included-ai");
  if (ai.includes("premium-ai")) return ["premium-ai"];
  if (ai.includes("included-ai")) return ["included-ai"];
  return ["heuristic"];
}

function resolveArchetype(ctx: PlanContext): SceneEnv["archetype"] {
  if (!ctx.prefs.showArchetype) return undefined;
  const fromNarrative: Archetype | undefined = ctx.report.narrative?.archetype;
  if (fromNarrative) return { value: fromNarrative, provenance: narrativeArchetypeProvenance(ctx) };
  const derived = archetypeFromContext(ctx);
  return derived ? { value: derived, provenance: ["heuristic"] } : undefined;
}

function trimToMax(drafts: SlideDraft[], maxScenes: number | undefined): SlideDraft[] {
  if (maxScenes === undefined || !Number.isFinite(maxScenes)) return drafts;
  // `drafts` excludes the share scene, which is always appended.
  const limit = Math.max(MANDATORY_SCENES.length, Math.floor(maxScenes)) - 1;
  let kept = drafts;
  for (const scene of DROP_ORDER) {
    if (kept.length <= limit) break;
    kept = kept.filter((d) => d.scene !== scene);
  }
  return kept;
}

/**
 * Plan the Wrapped story: an ordered list of slides following SCENE_ORDER, omitting any
 * scene the data cannot genuinely support. Deterministic: the same report and options
 * always produce the same slides (copy variants and palettes are seeded by the report).
 */
/** A story is at most this many scenes unless the caller asks otherwise (intro, summary and share always stay). */
export const DEFAULT_MAX_SCENES = 15;

export function planSlides(report: Omit<WrappedReport, "slides"> | WrappedReport, opts: PlanOptions = {}): WrappedSlide[] {
  const ctx = buildContext(report, opts);
  const env: SceneEnv = { ctx, plan: allocateMoments(ctx.moments), archetype: resolveArchetype(ctx) };

  const drafts: SlideDraft[] = [];
  for (const scene of SCENE_ORDER) {
    const build = BUILDERS[scene];
    if (!build) continue;
    const draft = build(env);
    if (draft) drafts.push(draft);
  }
  const kept = trimToMax(drafts, opts.maxScenes ?? DEFAULT_MAX_SCENES);

  const scenes: SceneKind[] = [...kept.map((d) => d.scene), "share"];
  const r = ctx.report;
  const palettes = assignPalettes(
    scenes,
    `${r.reportId}|${r.period.start}|${r.period.end}`,
    signaturePalette(ctx.themes[0]?.label ?? ctx.projects[0]?.name ?? r.reportId),
  );
  const finish = (d: SlideDraft, i: number): WrappedSlide =>
    ({ ...d, id: stableId("slide", r.reportId, d.scene), order: i, palette: palettes[i] ?? "aurora" }) as WrappedSlide;

  const slides = kept.map(finish);
  slides.push(finish(share(env, slides), slides.length));
  return slides;
}
