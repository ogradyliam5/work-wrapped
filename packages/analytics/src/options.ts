import type { ProcessingMode, UserPreferences, WrappedReport, WrappedSlide } from "@workwrapped/schema";

/** Weights of the deterministic importance score (normalised to sum to 1). */
export interface RankingWeights {
  milestone: number;
  contribution: number;
  corroboration: number;
  projectRelevance: number;
  quantitative: number;
  uniqueness: number;
}

export const DEFAULT_WEIGHTS: Readonly<RankingWeights> = Object.freeze({
  milestone: 0.3,
  contribution: 0.2,
  corroboration: 0.15,
  projectRelevance: 0.15,
  quantitative: 0.1,
  uniqueness: 0.1,
});

/** Funnel targets. These are targets and caps, never quotas: weak events are never used to fill them. */
export interface FunnelTargets {
  significant: { min: number; max: number };
  highlights: { min: number; max: number };
  research: { min: number; max: number };
}

export const DEFAULT_FUNNEL: Readonly<FunnelTargets> = Object.freeze({
  significant: { min: 40, max: 80 },
  highlights: { min: 10, max: 20 },
  research: { min: 5, max: 8 },
});

/** Tunable thresholds. Defaults are calibrated on the synthetic demo year and documented in docs/analytics.md. */
export interface Thresholds {
  /** Minimum cosine similarity for two document groups to be linked at all. */
  clusterLink: number;
  /** Cosine above which a single shared term is enough to merge. */
  clusterStrong: number;
  /** Minimum participant/temporal support needed for a single-term link. */
  clusterSupport: number;
  /** Minimum records for a cluster to become a project. */
  projectMinActivity: number;
  /** Maximum number of projects reported. */
  maxProjects: number;
  /** Minimum type score for a record to become an event candidate. */
  eventMinScore: number;
  /** Days within which messages about the same achievement are merged. */
  eventMergeDays: number;
  /** Days after an event within which a retrospective / post-incident artefact still supports it. */
  artefactWindowDays: number;
  /** Minimum importance for a highlight. */
  highlightMinImportance: number;
  /** Importance a quiet month's best event needs to be guaranteed a highlight slot. */
  quietMonthFloor: number;
  /** Maximum share of highlights from a single project. */
  maxProjectShare: number;
  /** Minimum importance for a "significant" candidate. */
  significantMinImportance: number;
  /** Minimum importance for a research candidate. */
  researchMinImportance: number;
  /** Days at the start of retained data used as the "already known" baseline for new collaborators. */
  newCollaboratorBaselineDays: number;
  /** Maximum event candidates kept in the report. */
  maxCandidates: number;
}

export const DEFAULT_THRESHOLDS: Readonly<Thresholds> = Object.freeze({
  clusterLink: 0.2,
  clusterStrong: 0.5,
  clusterSupport: 0.3,
  projectMinActivity: 8,
  maxProjects: 12,
  eventMinScore: 2,
  eventMergeDays: 7,
  artefactWindowDays: 14,
  highlightMinImportance: 0.35,
  quietMonthFloor: 0.45,
  maxProjectShare: 0.4,
  significantMinImportance: 0.3,
  researchMinImportance: 0.5,
  newCollaboratorBaselineDays: 30,
  maxCandidates: 250,
});

/** User-requested project corrections that are re-applied deterministically on every run. */
export interface ProjectOverrides {
  /** Merge projects (by id or name) into a target (by id or name). */
  merges?: Array<{ from: string[]; into: string }>;
  /** Split documents matching any keyword out of a project into a new one. */
  splits?: Array<{ from: string; keywords: string[]; name: string }>;
  renames?: Array<{ project: string; name: string }>;
  hidden?: string[];
}

export interface AnalyseOptions {
  /**
   * User preferences. When omitted (or when `sources` is omitted) every source present in the dataset is
   * analysed, because acquisition has already applied the user's source choices.
   */
  preferences?: Partial<UserPreferences>;
  weights?: Partial<RankingWeights>;
  funnel?: { significant?: Partial<FunnelTargets["significant"]>; highlights?: Partial<FunnelTargets["highlights"]>; research?: Partial<FunnelTargets["research"]> };
  thresholds?: Partial<Thresholds>;
  /** Fixed clock for determinism. Defaults to `dataset.acquiredAt`. */
  now?: string | Date;
  runId?: string;
  reportId?: string;
  mode?: ProcessingMode;
  projectOverrides?: ProjectOverrides;
  /** Override the slide planner (defaults to `@workwrapped/story` `planSlides`). */
  planSlides?: (report: Omit<WrappedReport, "slides">) => WrappedSlide[];
  /** Where the story is being built; the Intro's wording depends on it, so it is set before planning. */
  builtOn?: WrappedReport["builtOn"];
}

export interface ResolvedOptions {
  weights: RankingWeights;
  funnel: FunnelTargets;
  thresholds: Thresholds;
  mode: ProcessingMode;
  projectOverrides: ProjectOverrides;
}

export function normaliseWeights(partial?: Partial<RankingWeights>): RankingWeights {
  const merged: RankingWeights = { ...DEFAULT_WEIGHTS, ...(partial ?? {}) };
  const keys = Object.keys(merged) as Array<keyof RankingWeights>;
  for (const k of keys) merged[k] = Number.isFinite(merged[k]) && merged[k] > 0 ? merged[k] : 0;
  const sum = keys.reduce((s, k) => s + merged[k], 0);
  if (sum <= 0) return { ...DEFAULT_WEIGHTS };
  for (const k of keys) merged[k] = merged[k] / sum;
  return merged;
}

export function resolveOptions(options: AnalyseOptions = {}): ResolvedOptions {
  const f = options.funnel ?? {};
  return {
    weights: normaliseWeights(options.weights),
    funnel: {
      significant: { ...DEFAULT_FUNNEL.significant, ...(f.significant ?? {}) },
      highlights: { ...DEFAULT_FUNNEL.highlights, ...(f.highlights ?? {}) },
      research: { ...DEFAULT_FUNNEL.research, ...(f.research ?? {}) },
    },
    thresholds: { ...DEFAULT_THRESHOLDS, ...(options.thresholds ?? {}) },
    mode: options.mode ?? "analytics",
    projectOverrides: options.projectOverrides ?? {},
  };
}
