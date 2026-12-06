import { clamp01, type Dataset, type EventCandidate, type EventType, type Project } from "@workwrapped/schema";
import { toContext, type AnalysisContext } from "./context";
import { monthlyActivity } from "./metrics";
import type { AnalyseOptions } from "./options";
import { quarterOf } from "./time";

export interface RankInput {
  projects?: readonly Project[];
  /** Activity units per month; defaults to the metrics engine's monthly activity. */
  monthlyActivity?: Record<string, number>;
}

export interface RankResult {
  /** All candidates with final scores, importance and research flags (sorted by date). */
  events: EventCandidate[];
  /** Selected highlights, most important first. */
  highlightIds: string[];
  significantIds: string[];
  researchIds: string[];
}

const PERSONAL_TYPES = new Set<EventType>(["certification", "training", "promotion", "new-responsibility", "recognition"]);

const byImportance = (a: EventCandidate, b: EventCandidate) => b.importance - a.importance || a.date.localeCompare(b.date) || a.id.localeCompare(b.id);

/** Highlight-eligible: completed, at least likely, personally involved, important enough, not disputed. */
export function isHighlightEligible(e: EventCandidate, minImportance: number): boolean {
  return (
    e.assertion === "completed" &&
    (e.confidence === "confirmed" || e.confidence === "likely") &&
    (e.contribution === "led" || e.contribution === "contributed" || e.contribution === "participated") &&
    e.verification !== "rejected" &&
    e.verification !== "disputed" &&
    e.reviewState !== "hidden" &&
    e.reviewState !== "rejected" &&
    e.importance >= minImportance
  );
}

/**
 * Deterministic importance ranking (§8) and diversity-aware selection.
 * Importance = weighted sum of milestone, contribution, corroboration, project relevance, quantitative
 * outcome and uniqueness. Confidence is kept separate: high importance + weak confidence => research.
 */
export function rankEvents(events: readonly EventCandidate[], input: Dataset | AnalysisContext, extra: RankInput = {}, options?: AnalyseOptions): RankResult {
  const ctx = toContext(input, options);
  const { weights, funnel, thresholds: T } = ctx.options;
  const projects = new Map((extra.projects ?? []).map((p) => [p.id, p] as const));
  const monthly = extra.monthlyActivity ?? monthlyActivity(ctx);
  const maxMonth = Math.max(1, ...Object.values(monthly));
  const quietness = (month: string) => clamp01(1 - (monthly[month] ?? 0) / maxMonth);
  const typeCounts = new Map<EventType, number>();
  for (const e of events) if (e.assertion === "completed" && e.contribution !== "mentioned") typeCounts.set(e.type, (typeCounts.get(e.type) ?? 0) + 1);
  const round = (x: number) => Math.round(x * 1000) / 1000;

  const scored: EventCandidate[] = events.map((e) => {
    const p = e.projectId ? projects.get(e.projectId) : undefined;
    const projectRelevance = p ? p.score : PERSONAL_TYPES.has(e.type) ? 0.5 : 0.2;
    const same = Math.max(1, typeCounts.get(e.type) ?? 0);
    const uniqueness = clamp01(0.6 / Math.sqrt(same) + 0.4 * quietness(e.month));
    const s = { ...e.scores, projectRelevance: round(projectRelevance), uniqueness: round(uniqueness) };
    const total = clamp01(
      weights.milestone * s.milestone +
        weights.contribution * s.contribution +
        weights.corroboration * s.corroboration +
        weights.projectRelevance * s.projectRelevance +
        weights.quantitative * s.quantitative +
        weights.uniqueness * s.uniqueness,
    );
    s.total = round(total);
    return { ...e, scores: s, importance: round(total), researchCandidate: false };
  });

  // ---- Highlights: monthly -> quarterly -> annual ----
  const eligible = scored.filter((e) => isHighlightEligible(e, T.highlightMinImportance)).sort(byImportance);
  const byMonth = new Map<string, EventCandidate[]>();
  for (const e of eligible) {
    let l = byMonth.get(e.month);
    if (!l) byMonth.set(e.month, (l = []));
    l.push(e);
  }
  const monthlyBest = [...byMonth.values()].flatMap((l) => l.slice(0, 3));
  const byQuarter = new Map<string, EventCandidate[]>();
  for (const e of monthlyBest.sort(byImportance)) {
    const q = quarterOf(e.month);
    let l = byQuarter.get(q);
    if (!l) byQuarter.set(q, (l = []));
    if (l.length < 6) l.push(e);
  }
  const pool = [...byQuarter.values()].flat().sort(byImportance);
  const max = Math.max(0, funnel.highlights.max);
  const cap = Math.max(1, Math.ceil(T.maxProjectShare * max));
  const selected: EventCandidate[] = [];
  const chosen = new Set<string>();
  const perProject = new Map<string, number>();
  const tryAdd = (e: EventCandidate, ignoreCap = false) => {
    if (selected.length >= max || chosen.has(e.id)) return;
    if (e.projectId && !ignoreCap && (perProject.get(e.projectId) ?? 0) >= cap) return;
    selected.push(e);
    chosen.add(e.id);
    if (e.projectId) perProject.set(e.projectId, (perProject.get(e.projectId) ?? 0) + 1);
  };
  // 1. Every covered month keeps its best event if it is important enough (quiet months included).
  for (const m of ctx.months) {
    const best = byMonth.get(m)?.[0];
    if (best && best.importance >= T.quietMonthFloor) tryAdd(best);
  }
  // 2. Rare, high-value outcomes.
  for (const e of pool) if (e.scores.quantitative >= 0.8 || e.scores.uniqueness >= 0.8) tryAdd(e);
  // 3. By importance, respecting the per-project cap.
  for (const e of pool) tryAdd(e);
  // 4. Below the target minimum, consider other eligible events (never weak ones).
  for (const e of eligible) if (selected.length < funnel.highlights.min) tryAdd(e);
  const highlightIds = selected.sort(byImportance).map((e) => e.id);

  // ---- Significant candidates ----
  const significant = scored
    .filter(
      (e) =>
        (chosen.has(e.id) ||
          ((e.assertion === "completed" || e.assertion === "unknown") && e.contribution !== "mentioned" && e.confidence !== "contradicted" && e.importance >= T.significantMinImportance)),
    )
    .sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)) || byImportance(a, b))
    .slice(0, Math.max(funnel.significant.max, highlightIds.length));
  const significantIds = significant.map((e) => e.id);

  // ---- Research candidates: important but weakly evidenced ----
  const research = scored
    .filter(
      (e) =>
        !chosen.has(e.id) &&
        (e.assertion === "completed" || e.assertion === "unknown") &&
        (e.confidence === "possible" || e.confidence === "unverified") &&
        e.contribution !== "mentioned" &&
        e.importance >= T.researchMinImportance,
    )
    .sort(byImportance)
    .slice(0, funnel.research.max);
  const researchIds = research.map((e) => e.id);
  const researchSet = new Set(researchIds);
  for (const e of scored) if (researchSet.has(e.id)) e.researchCandidate = true;

  // ---- Bound the candidate list ----
  const keep = new Set([...highlightIds, ...significantIds, ...researchIds]);
  const rest = scored.filter((e) => !keep.has(e.id)).sort(byImportance);
  for (const e of rest) if (keep.size < T.maxCandidates) keep.add(e.id);
  const out = scored.filter((e) => keep.has(e.id)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return { events: out, highlightIds, significantIds, researchIds };
}
