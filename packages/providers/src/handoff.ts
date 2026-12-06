import type { Evidence, IntelligencePatch, ProviderId, WrappedReport } from "@workwrapped/schema";
import { applyPatch, type ApplyOptions } from "./apply";
import { researchCandidates } from "./common";
import { PREMIUM_MAX_EVENT_OPS, PREMIUM_MAX_TOPICS } from "./types";
import { validatePatch } from "./validate";

export interface ResearchPack {
  kind: "workwrapped.research-pack";
  schemaVersion: "1.0.0";
  provider: ProviderId;
  reportId: string;
  basedOnVersion: number;
  period: { start: string; end: string; timeZone: string; label: string };
  projects: Array<{ id: string; name: string }>;
  candidates: Array<{
    id: string;
    date: string;
    title: string;
    description: string;
    type: string;
    projectId?: string;
    contribution: string;
    confidence: string;
    verification: string;
    importance: number;
    uncertainties: string[];
    evidenceIds: string[];
  }>;
  evidence: Evidence[];
  contract: {
    summary: string;
    limits: { maxEventOperations: number; maxTopics: number; maxEvidence: number };
    skeleton: IntelligencePatch;
  };
}

export interface HandoffBundle {
  fileName: string;
  ledgerJson: string;
  instructions: string;
}

const MAX_CANDIDATES = 8;

const CONTRACT_SUMMARY = [
  "Return ONE JSON object matching IntelligencePatch (schemaVersion \"1.0.0\").",
  "Required: patchId (unique string), reportId and basedOnVersion exactly as given, provider as given, createdAt (ISO 8601 with offset), operations[].",
  "Allowed operations: update-event {eventId, changes, addEvidenceIds, rationale}; add-event {event, rationale} (event.provider must equal provider); reject-event {eventId, reason, contradictingEvidenceIds}; rename-project {projectId, name, summary?, rationale}; set-narrative {section: intro|year-summary|project-story|looking-ahead, refId?, text}; set-archetype {archetype}.",
  "changes may contain only: title, description, type, date, contribution, personalContribution, documentedOutcome, businessImpact, quantities, confidence, verification, uncertainties, contextualScores (all 8 fields), projectId.",
  `At most ${PREMIUM_MAX_EVENT_OPS} update-event/add-event operations and at most ${PREMIUM_MAX_TOPICS} topics.`,
  "Every evidence id you cite must be in the pack's evidence or in your patch's evidence[] (new Evidence objects with unique ids; excerpt <= 280 chars; link = the item's own Microsoft 365 webUrl).",
  "confidence \"confirmed\" or verification \"verified\" requires at least one supporting evidence id in addEvidenceIds.",
  "Do not include URLs in free text unless they are evidence links. Metrics cannot be changed.",
].join("\n");

function skeleton(report: WrappedReport, provider: ProviderId): IntelligencePatch {
  return {
    schemaVersion: "1.0.0",
    patchId: "<unique id>",
    reportId: report.reportId,
    basedOnVersion: report.version,
    provider,
    createdAt: "<ISO 8601 timestamp>",
    topics: [],
    operations: [],
    evidence: [],
    notes: "",
  };
}

/** Minimal private research pack: <= 8 weak-confidence candidates by importance and only their evidence. */
export function buildResearchPack(report: WrappedReport, provider: ProviderId): ResearchPack {
  const candidates = researchCandidates(report, MAX_CANDIDATES);
  const evidenceIds = new Set(candidates.flatMap((c) => c.evidenceIds));
  const projectIds = new Set(candidates.map((c) => c.projectId).filter((x): x is string => !!x));
  return {
    kind: "workwrapped.research-pack",
    schemaVersion: "1.0.0",
    provider,
    reportId: report.reportId,
    basedOnVersion: report.version,
    period: { start: report.period.start, end: report.period.end, timeZone: report.period.timeZone, label: report.period.label },
    projects: report.projects.filter((p) => p.status !== "hidden" && (projectIds.has(p.id) || p.status === "confirmed")).map((p) => ({ id: p.id, name: p.name })),
    candidates: candidates.map((c) => ({
      id: c.id,
      date: c.date,
      title: c.title,
      description: c.description,
      type: c.type,
      ...(c.projectId ? { projectId: c.projectId } : {}),
      contribution: c.contribution,
      confidence: c.confidence,
      verification: c.verification,
      importance: c.importance,
      uncertainties: c.uncertainties,
      evidenceIds: c.evidenceIds,
    })),
    evidence: report.evidence.filter((e) => evidenceIds.has(e.id)),
    contract: { summary: CONTRACT_SUMMARY, limits: { maxEventOperations: PREMIUM_MAX_EVENT_OPS, maxTopics: PREMIUM_MAX_TOPICS, maxEvidence: 80 }, skeleton: skeleton(report, provider) },
  };
}

function instructionsFor(pack: ResearchPack, audience: string): string {
  return [
    `# WorkWrapped research pack for ${audience}`,
    "",
    `This private pack belongs to the signed-in employee. Research ONLY in their own Microsoft 365 context, for the period ${pack.period.label} (${pack.period.start} to ${pack.period.end}, ${pack.period.timeZone}).`,
    `It lists ${pack.candidates.length} candidate highlight(s) whose evidence is weak. For each, look for the employee's own emails, meetings, chats and documents that confirm, correct or contradict it.`,
    "",
    "Rules:",
    "- Do not share, forward or store this pack or your findings anywhere except the reply.",
    "- Never invent facts, numbers, names or links; cite evidence for every change.",
    "- Never research other people's performance; this is a celebration of the employee's own work, not an appraisal.",
    "- Reply with ONLY the JSON patch described below (no prose).",
    "",
    "Patch contract:",
    pack.contract.summary,
    "",
    "Start from contract.skeleton in the pack and keep reportId, basedOnVersion and provider unchanged.",
  ].join("\n");
}

/** Pack for the Cowork skill (user drops the file into Cowork; the result comes back via importHandoffResult). */
export function buildCoworkHandoff(report: WrappedReport): HandoffBundle {
  const pack = buildResearchPack(report, "cowork");
  return { fileName: `workwrapped-${report.reportId}-v${report.version}-cowork-pack.json`, ledgerJson: JSON.stringify(pack, null, 2), instructions: instructionsFor(pack, "Microsoft Copilot Cowork") };
}

/** Same pack shape for the Copilot Studio "WorkWrapped Premium" agent (Copilot harness). */
export function buildHarnessRequest(report: WrappedReport): HandoffBundle {
  const pack = buildResearchPack(report, "copilot-harness");
  return { fileName: `workwrapped-${report.reportId}-v${report.version}-harness-request.json`, ledgerJson: JSON.stringify(pack, null, 2), instructions: instructionsFor(pack, 'the Copilot Studio "WorkWrapped Premium" agent') };
}

export type ImportResult = { ok: true; report: WrappedReport; patch: IntelligencePatch; warnings: string[] } | { ok: false; errors: string[] };

/** Parse, validate and apply a handoff result (string or object). Never throws for bad input. */
export function importHandoffResult(report: WrappedReport, json: string | unknown, opts: ApplyOptions & { expectedProvider?: ProviderId } = {}): ImportResult {
  let raw: unknown = json;
  if (typeof json === "string") {
    try {
      raw = JSON.parse(json);
    } catch (e) {
      return { ok: false, errors: [`not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
    }
  }
  const v = validatePatch(report, raw, { allowRebase: !!opts.allowRebase });
  if (!v.ok) return v;
  if (opts.expectedProvider && v.patch.provider !== opts.expectedProvider) return { ok: false, errors: [`expected a ${opts.expectedProvider} patch, got ${v.patch.provider}`] };
  const next = applyPatch(report, v.patch, opts);
  return { ok: true, report: next, patch: v.patch, warnings: v.warnings };
}
