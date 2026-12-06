/**
 * @workwrapped/analytics — Version 0, the deterministic analytics engine.
 * No LLM calls, no embeddings, no network. Runs in Node and the browser.
 */
export { analyse } from "./analyse";
export {
  DEFAULT_FUNNEL,
  DEFAULT_THRESHOLDS,
  DEFAULT_WEIGHTS,
  normaliseWeights,
  resolveOptions,
  type AnalyseOptions,
  type FunnelTargets,
  type ProjectOverrides,
  type RankingWeights,
  type ResolvedOptions,
  type Thresholds,
} from "./options";
export { createContext, isContext, toContext, resolvePreferences, type AnalysisContext, type RecordSet } from "./context";

// Stages (reusable by other providers).
export { computeMetrics, activityUnits, monthlyActivity, completenessFor, isAfterHours, mergedMeetingIntervals } from "./metrics";
export { buildCollaboration, collaboratorStats, collaborationStrength, isFrequent, type CollaborationResult, type CollaboratorStats } from "./collaboration";
export { collectInteractions, countedMeetings, isCountedMeeting, type Interaction } from "./interactions";
export { discoverProjects, buildProjectDocs, type ProjectDiscovery, type ProjectDoc } from "./projects";
export { extractEvents, scanRecord, sameAchievement, type ExtractionResult, type RecordCandidate } from "./events/extract";
export { assessAssertion } from "./events/assertion";
export { extractQuantities, quantitativeScore } from "./events/quantities";
export { RULES as EVENT_RULES, FAMILY as EVENT_FAMILY, MILESTONE_WEIGHT, TYPE_LABEL as EVENT_TYPE_LABEL } from "./events/rules";
export { rankEvents, isHighlightEligible, type RankResult } from "./ranking";
export { selectAchievements, headlineFor, storyFor } from "./achievements";
export { deriveThemes, classifyTrend } from "./themes";
export { buildTimeline } from "./timeline";
export { evidenceFromRecord } from "./evidence";

// Manual project corrections (pure functions returning an updated report).
export { mergeProjects, splitProject, renameProject, hideProject, unhideProject, type EditOptions } from "./project-edits";

// Low-level helpers.
export { labelPropagation } from "./communities";
export { mergeIntervals, clipIntervals, totalDuration, type Interval } from "./intervals";
export { cosine, idf, tfidfVector } from "./tfidf";
export { normaliseSubject, cleanSubject, extractCodes, contentTokens, STOP_WORDS } from "./text";
export { classifyAddress, isExternalEmail, PeopleIndex, type PersonRef } from "./people";
export { ZonedClock } from "./time";
