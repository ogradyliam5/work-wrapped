import { type ConfidenceState, type Evidence, type EventCandidate, type IntelligencePatch, type ProviderId, type Quantity, stableId, type WrappedReport } from "@workwrapped/schema";

export const WEAK_CONFIDENCE: ReadonlySet<ConfidenceState> = new Set<ConfidenceState>(["unverified", "possible"]);

/** Events still in play (not rejected by a provider or hidden/rejected by the user). */
export function liveEvents(report: WrappedReport): EventCandidate[] {
  return report.events.filter((e) => e.verification !== "rejected" && e.reviewState !== "hidden" && e.reviewState !== "rejected");
}

export function byImportance(a: EventCandidate, b: EventCandidate): number {
  return b.importance - a.importance || a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
}

/** Research candidates: flagged by analytics or weakly evidenced, most important first. */
export function researchCandidates(report: WrappedReport, max: number): EventCandidate[] {
  return liveEvents(report)
    .filter((e) => e.researchCandidate || WEAK_CONFIDENCE.has(e.confidence))
    .sort(byImportance)
    .slice(0, max);
}

export function evidenceFor(report: WrappedReport, event: Pick<EventCandidate, "evidenceIds">): Evidence[] {
  const byId = new Map(report.evidence.map((e) => [e.id, e]));
  return event.evidenceIds.map((id) => byId.get(id)).filter((e): e is Evidence => !!e);
}

export function projectName(report: WrappedReport, id: string | undefined): string | undefined {
  return id ? report.projects.find((p) => p.id === id)?.name : undefined;
}

export function newPatch(report: WrappedReport, provider: ProviderId, now: Date, rest: Partial<IntelligencePatch> = {}): IntelligencePatch {
  return {
    schemaVersion: "1.0.0",
    patchId: stableId("patch", provider, report.reportId, String(report.version), now.toISOString()),
    reportId: report.reportId,
    basedOnVersion: report.version,
    provider,
    createdAt: now.toISOString(),
    topics: [],
    operations: [],
    evidence: [],
    notes: "",
    ...rest,
  };
}

/** One step up the confidence ladder, never beyond "likely" (only evidence-backed review may confirm). */
export function raiseConfidence(c: ConfidenceState): ConfidenceState {
  if (c === "unverified") return "possible";
  if (c === "possible") return "likely";
  return c;
}

const STOP = new Set(["with", "from", "that", "this", "have", "were", "been", "into", "about", "your", "their", "will", "project", "update", "meeting"]);

/** Significant lowercase tokens (>= 4 chars, not stop words). */
export function tokens(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 4 && !STOP.has(t)))];
}

/** A quantity is grounded when its text (or its value) literally occurs in the supplied evidence. */
export function isGroundedQuantity(q: Quantity, corpus: string): boolean {
  const hay = corpus.toLowerCase();
  if (q.text && hay.includes(q.text.toLowerCase())) return true;
  const v = String(q.value);
  return v.length >= 2 && new RegExp(`(^|[^0-9.])${v.replace(".", "\\.")}([^0-9]|$)`).test(hay);
}

export function cap(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
