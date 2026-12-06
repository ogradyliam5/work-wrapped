import {
  clamp01,
  type DeterministicScores,
  type EventCandidate,
  type IntelligencePatch,
  monthKey,
  type NarrativeText,
  PROVIDER_PROVENANCE,
  type SourceType,
  type WrappedReport,
  type WrappedSlide,
} from "@workwrapped/schema";
import { validatePatch } from "./validate";

export interface ApplyOptions {
  /** Story re-planner (e.g. @workwrapped/story planSlides). When given, slides are rebuilt from the patched report. */
  replan?: (r: WrappedReport) => WrappedSlide[];
  allowRebase?: boolean;
  now?: () => Date;
}

export class PatchValidationError extends Error {
  constructor(readonly errors: string[]) {
    super(`Invalid intelligence patch: ${errors.slice(0, 5).join("; ")}${errors.length > 5 ? ` (+${errors.length - 5} more)` : ""}`);
    this.name = "PatchValidationError";
  }
}

const MILESTONE_TYPES = new Set<EventCandidate["type"]>(["go-live", "deployment", "launch", "completion", "approval", "sign-off", "contract-award", "delivery-milestone", "promotion", "certification"]);
const CONTRIBUTION_WEIGHT: Record<EventCandidate["contribution"], number> = { led: 1, contributed: 0.7, participated: 0.4, mentioned: 0.2, unknown: 0.3 };

/**
 * Deterministic scores for a provider-added event that arrives without them. Documented rule:
 *   milestone       = 0.8 for milestone-like types (go-live, launch, sign-off, ...), else 0.4
 *   contribution    = led 1 · contributed 0.7 · participated 0.4 · mentioned 0.2 · unknown 0.3
 *   corroboration   = min(1, distinct source types / 3)
 *   projectRelevance= linked project's score, else 0.3
 *   quantitative    = 0.8 when quantities are present, else 0.2
 *   uniqueness      = 0.5 (unknown until clustered)
 *   total           = 0.25·milestone + 0.2·contribution + 0.2·corroboration + 0.15·projectRelevance + 0.1·quantitative + 0.1·uniqueness
 */
export function scoreAddedEvent(event: Pick<EventCandidate, "type" | "contribution" | "sourceTypes" | "projectId" | "quantities">, report: Pick<WrappedReport, "projects">): DeterministicScores {
  const milestone = MILESTONE_TYPES.has(event.type) ? 0.8 : 0.4;
  const contribution = CONTRIBUTION_WEIGHT[event.contribution];
  const corroboration = clamp01(new Set(event.sourceTypes).size / 3);
  const projectRelevance = event.projectId ? (report.projects.find((p) => p.id === event.projectId)?.score ?? 0.3) : 0.3;
  const quantitative = event.quantities.length > 0 ? 0.8 : 0.2;
  const uniqueness = 0.5;
  const total = clamp01(0.25 * milestone + 0.2 * contribution + 0.2 * corroboration + 0.15 * projectRelevance + 0.1 * quantitative + 0.1 * uniqueness);
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return { milestone: r(milestone), contribution: r(contribution), corroboration: r(corroboration), projectRelevance: r(projectRelevance), quantitative: r(quantitative), uniqueness: r(uniqueness), total: r(total) };
}

const importanceOf = (e: Pick<EventCandidate, "contextualScores" | "scores">) => clamp01(e.contextualScores?.total ?? e.scores.total);

function union<T>(a: readonly T[], b: readonly T[]): T[] {
  return [...new Set([...a, ...b])];
}

/**
 * Apply a validated patch immutably: returns a NEW report (the input is never mutated).
 * Validation runs again here, so an unvalidated patch can never slip through.
 */
export function applyPatch(report: WrappedReport, patch: IntelligencePatch, opts: ApplyOptions = {}): WrappedReport {
  const result = validatePatch(report, patch, { allowRebase: !!opts.allowRebase });
  if (!result.ok) throw new PatchValidationError(result.errors);
  const p = result.patch;
  const next = structuredClone(report);
  const provenance = PROVIDER_PROVENANCE[p.provider];
  const nowIso = (opts.now?.() ?? new Date()).toISOString();
  const tz = next.period.timeZone;

  const evidenceIds = new Set(next.evidence.map((e) => e.id));
  for (const ev of p.evidence) {
    if (evidenceIds.has(ev.id)) continue;
    next.evidence.push(structuredClone(ev));
    evidenceIds.add(ev.id);
  }
  const evidenceSource = new Map<string, SourceType>(next.evidence.map((e) => [e.id, e.sourceType]));
  const sourcesOf = (ids: readonly string[]) => ids.map((id) => evidenceSource.get(id)).filter((s): s is SourceType => !!s);
  const text = (t: string): NarrativeText => ({ text: t, provider: p.provider, provenance });

  for (const op of p.operations) {
    switch (op.op) {
      case "update-event": {
        const idx = next.events.findIndex((e) => e.id === op.eventId);
        const cur = next.events[idx];
        if (!cur) break;
        const { contextualScores, ...changes } = op.changes;
        const updated: EventCandidate = {
          ...cur,
          ...changes,
          ...(contextualScores ? { contextualScores } : {}),
          evidenceIds: union(cur.evidenceIds, op.addEvidenceIds),
          sourceTypes: union(cur.sourceTypes, sourcesOf(op.addEvidenceIds)),
          provider: p.provider,
          provenance,
        };
        if (changes.date) updated.month = monthKey(changes.date, tz);
        updated.importance = importanceOf(updated);
        next.events[idx] = updated;
        break;
      }
      case "add-event": {
        const ev = structuredClone(op.event);
        const sourceTypes = union(ev.sourceTypes, sourcesOf(ev.evidenceIds));
        const scores = ev.scores ?? scoreAddedEvent({ ...ev, sourceTypes }, next);
        const added: EventCandidate = { ...ev, sourceTypes, scores, month: monthKey(ev.date, tz), provider: p.provider, provenance, importance: 0 };
        added.importance = importanceOf(added);
        next.events.push(added);
        break;
      }
      case "reject-event": {
        const idx = next.events.findIndex((e) => e.id === op.eventId);
        const cur = next.events[idx];
        if (!cur) break;
        next.events[idx] = {
          ...cur,
          verification: "rejected",
          confidence: op.contradictingEvidenceIds.length ? "contradicted" : cur.confidence,
          evidenceIds: union(cur.evidenceIds, op.contradictingEvidenceIds),
          uncertainties: [...cur.uncertainties, `Rejected by ${p.provider}: ${op.reason}`],
          researchCandidate: false,
          provider: p.provider,
          provenance,
        };
        break;
      }
      case "rename-project": {
        const idx = next.projects.findIndex((pr) => pr.id === op.projectId);
        const cur = next.projects[idx];
        if (!cur) break;
        next.projects[idx] = {
          ...cur,
          name: op.name,
          aliases: cur.name !== op.name ? union(cur.aliases, [cur.name]) : cur.aliases,
          ...(op.summary !== undefined ? { summary: op.summary } : {}),
          provenance,
        };
        break;
      }
      case "set-narrative": {
        if (op.section === "intro") next.narrative.intro = text(op.text);
        else if (op.section === "year-summary") next.narrative.yearSummary = text(op.text);
        else if (op.section === "project-story" && op.refId) next.narrative.projectStories[op.refId] = text(op.text);
        else if (op.section === "looking-ahead" && !next.narrative.lookingAhead.some((l) => l.text === op.text)) next.narrative.lookingAhead.push(text(op.text));
        break;
      }
      case "set-archetype":
        next.narrative.archetype = structuredClone(op.archetype);
        break;
    }
  }

  next.funnel.researchCandidates = next.events.filter((e) => e.researchCandidate && e.verification !== "rejected").length;
  next.version = report.version + 1;
  next.appliedPatchIds = [...next.appliedPatchIds, p.patchId];
  if (p.cost && !next.costs.some((c) => c.id === p.cost?.id)) next.costs = [...next.costs, structuredClone(p.cost)];
  if (!next.providersApplied.includes(p.provider)) next.providersApplied = [...next.providersApplied, p.provider];
  next.updatedAt = nowIso;
  if (opts.replan) next.slides = opts.replan(next);
  return next;
}
