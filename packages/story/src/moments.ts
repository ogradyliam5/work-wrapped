import type { Achievement, AchievementCategory, ConfidenceState, EventCandidate, EventType } from "@workwrapped/schema";
import type { MomentItem } from "./types";

/** Higher is stronger. "unverified" confidence means no assessment, so it ranks below "possible". */
export const CONFIDENCE_RANK: Record<ConfidenceState, number> = {
  contradicted: 0,
  unverified: 1,
  possible: 2,
  likely: 3,
  confirmed: 4,
};

/** The user explicitly kept this event (accepted it, or edited it in review). */
export function isUserChosen(e: EventCandidate): boolean {
  return e.reviewState === "accepted" || e.reviewState === "edited";
}

/**
 * Event-level eligibility for any moment scene:
 * - assertion "completed" (never planned/proposed/tentative/negated/unknown)
 * - verification not "rejected"/"disputed"
 * - reviewState not "hidden"/"rejected"
 * - confidence >= "possible", or the user explicitly accepted/edited it (never if contradicted)
 */
export function isEligibleEvent(e: EventCandidate): boolean {
  if (e.assertion !== "completed") return false;
  if (e.verification === "rejected" || e.verification === "disputed") return false;
  if (e.reviewState === "hidden" || e.reviewState === "rejected") return false;
  if (e.confidence === "contradicted") return false;
  return CONFIDENCE_RANK[e.confidence] >= CONFIDENCE_RANK.possible || isUserChosen(e);
}

/** Strong enough to anchor a scene or be the defining achievement on its own. */
export function isStrong(e: EventCandidate): boolean {
  return CONFIDENCE_RANK[e.confidence] >= CONFIDENCE_RANK.likely || isUserChosen(e);
}

const TYPE_CATEGORY: Record<EventType, AchievementCategory> = {
  "go-live": "milestone",
  deployment: "milestone",
  launch: "milestone",
  completion: "milestone",
  approval: "milestone",
  "sign-off": "milestone",
  "contract-award": "milestone",
  "delivery-milestone": "milestone",
  decision: "milestone",
  "issue-resolution": "problem-solved",
  "business-outcome": "impact",
  "quantified-improvement": "impact",
  savings: "impact",
  revenue: "impact",
  recognition: "recognition",
  "customer-feedback": "recognition",
  promotion: "growth",
  certification: "growth",
  training: "growth",
  "new-responsibility": "growth",
  other: "milestone",
};

export function categoryFor(e: EventCandidate, a?: Achievement): AchievementCategory {
  if (a) return a.category;
  if (e.type === "other" && (e.scores?.uniqueness ?? 0) >= 0.6) return "unexpected";
  return TYPE_CATEGORY[e.type];
}

export interface Moment {
  event: EventCandidate;
  achievement?: Achievement;
  category: AchievementCategory;
  /** Visible (root) project id after hidden/merged resolution. */
  projectId?: string;
  projectName?: string;
  userChosen: boolean;
  strong: boolean;
}

/**
 * Ranking: curated achievements first (by rank), then remaining events by importance.
 * Ties break on date then id so the order is fully deterministic.
 */
export function compareMoments(a: Moment, b: Moment): number {
  const ra = a.achievement ? a.achievement.rank : Number.POSITIVE_INFINITY;
  const rb = b.achievement ? b.achievement.rank : Number.POSITIVE_INFINITY;
  if (ra !== rb) return ra - rb;
  if (a.event.importance !== b.event.importance) return b.event.importance - a.event.importance;
  if (a.event.date !== b.event.date) return a.event.date < b.event.date ? -1 : 1;
  return a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0;
}

export const byDate = (a: Moment, b: Moment) =>
  a.event.date < b.event.date ? -1 : a.event.date > b.event.date ? 1 : a.event.id < b.event.id ? -1 : 1;

export function momentTitle(m: Moment): string {
  return (m.achievement?.headline || m.event.title).trim();
}

export function momentDetail(m: Moment): string | undefined {
  const e = m.event;
  const d = m.achievement?.story || e.documentedOutcome || e.personalContribution || e.description;
  const t = d?.trim();
  if (!t || t === momentTitle(m) || t === `${e.title}.`) return undefined;
  return t;
}

export function toMomentItem(m: Moment): MomentItem {
  const item: MomentItem = {
    eventId: m.event.id,
    date: m.event.date,
    title: momentTitle(m),
    type: m.event.type,
    // Keep the event's own confidence so the UI can flag "possible" moments as unconfirmed.
    confidence: m.event.confidence,
  };
  const detail = momentDetail(m);
  if (detail) item.detail = detail;
  if (m.projectName) item.projectName = m.projectName;
  return item;
}

export interface MomentPlan {
  defining?: Moment;
  alternatives: Moment[];
  standout: Moment[];
  problems: Moment[];
  impact: Moment[];
  recognition: Moment[];
  growth: Moment[];
  unexpected?: Moment;
}

export const MOMENT_CAPS = { standout: 5, problems: 4, impact: 4, recognition: 4, growth: 4, alternatives: 4 } as const;

/** A scene needs at least one strong (>= likely, or user-chosen) item to anchor it. */
function anchored(list: Moment[], min = 1): Moment[] {
  return list.length >= min && list.some((m) => m.strong) ? list : [];
}

/**
 * Allocate eligible moments (already ranked) to scenes. Each event appears in at most one
 * moment scene, and the defining achievement is held back for its own reveal.
 */
export function allocateMoments(ranked: Moment[]): MomentPlan {
  const definingCandidates = ranked.filter((m) => m.strong && m.category !== "unexpected");
  const defining = definingCandidates[0];
  const alternatives = definingCandidates.slice(1, 1 + MOMENT_CAPS.alternatives);
  const rest = ranked.filter((m) => m !== defining);
  const of = (c: AchievementCategory) => rest.filter((m) => m.category === c);

  const milestones = of("milestone");
  const standout = anchored(milestones.slice(0, MOMENT_CAPS.standout), 2);
  const used = new Set(standout.map((m) => m.event.id));

  const problems = anchored(of("problem-solved").slice(0, MOMENT_CAPS.problems));
  const impact = anchored(of("impact").slice(0, MOMENT_CAPS.impact));
  const recognition = anchored(of("recognition").slice(0, MOMENT_CAPS.recognition));
  const growth = anchored(of("growth").slice(0, MOMENT_CAPS.growth));

  let unexpected = of("unexpected").find((m) => m.strong);
  if (!unexpected) {
    unexpected = milestones
      .filter((m) => m.strong && !used.has(m.event.id) && (m.event.scores?.uniqueness ?? 0) >= 0.75)
      .sort((a, b) => (b.event.scores?.uniqueness ?? 0) - (a.event.scores?.uniqueness ?? 0) || compareMoments(a, b))[0];
  }

  return {
    defining,
    alternatives,
    standout: [...standout].sort(byDate),
    problems: [...problems].sort(byDate),
    impact: [...impact].sort(byDate),
    recognition: [...recognition].sort(byDate),
    growth: [...growth].sort(byDate),
    unexpected,
  };
}
