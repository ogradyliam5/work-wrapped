/**
 * @workwrapped/story — deterministic presentation planner (no AI).
 *
 * Maps a WrappedReport to an ordered list of WrappedSlides with template-driven copy and
 * deterministic theming. Every processing mode (analytics-only, Copilot-enriched, premium)
 * uses this same planner; validated AI narrative is used when present.
 */
export { planSlides, MANDATORY_SCENES, DROP_ORDER } from "./plan";
export { deriveArchetype, ARCHETYPE_THRESHOLD } from "./archetype";
export { lookingAhead } from "./looking-ahead";
export { planShareOptions, SCENE_LABELS } from "./share";
export { buildSummaryStats, SUMMARY_SOURCES, type SummarySource } from "./summary";
export { FILES_MIN_TOUCHED } from "./scenes/files";
export { formatNumber, formatHours, formatPercent, HEADLINE_MAX } from "./format";
export { STORY_METRICS, STORY_METRIC_IDS } from "./metrics";
export { isEligibleEvent, CONFIDENCE_RANK } from "./moments";
export { MEETING_COMPARISONS } from "./scenes/activity";
export { BRAND_TAGLINE } from "./scenes/bookends";
export { assignPalettes, signaturePalette, PALETTES } from "./palettes";
export type { PlanOptions, ReportInput, StoryReport, SummaryStat, ShareOption, MomentItem } from "./types";
export { periodWords, type PeriodWords } from "./period";
export { isBenignCoverageNote } from "./context";
