import { z } from "zod";
import { IsoDateTime } from "./records";
import {
  Archetype,
  ConfidenceState,
  ContextualScores,
  ContributionLevel,
  CostRecord,
  Evidence,
  EventCandidate,
  EventType,
  ProviderId,
  Quantity,
  VerificationState,
} from "./ledger";

/**
 * Intelligence patches: the ONLY way an intelligence provider (Copilot Studio agent,
 * Copilot Chat/Retrieval APIs, Cowork skill, Copilot harness agent) may change a report.
 *
 * Providers never overwrite the report. They return a compact patch which is validated
 * against this schema and against the current report (ids, evidence, authority) before
 * it is applied. Metrics are deliberately NOT patchable: factual statistics are owned by
 * the deterministic engine.
 */

export const EventChanges = z
  .object({
    title: z.string().min(3).max(140),
    description: z.string().max(1200),
    type: EventType,
    date: IsoDateTime,
    contribution: ContributionLevel,
    personalContribution: z.string().max(600),
    documentedOutcome: z.string().max(600),
    businessImpact: z.string().max(600),
    quantities: z.array(Quantity).max(6),
    confidence: ConfidenceState,
    verification: VerificationState,
    uncertainties: z.array(z.string().max(300)).max(8),
    contextualScores: ContextualScores,
    projectId: z.string(),
  })
  .partial()
  .strict();
export type EventChanges = z.infer<typeof EventChanges>;

export const UpdateEventOp = z.object({
  op: z.literal("update-event"),
  eventId: z.string(),
  changes: EventChanges,
  /** New evidence discovered by the provider (must be included in the patch's evidence array). */
  addEvidenceIds: z.array(z.string()).default([]),
  rationale: z.string().max(600),
});

export const AddEventOp = z.object({
  op: z.literal("add-event"),
  event: EventCandidate.omit({ scores: true, importance: true }).extend({
    scores: EventCandidate.shape.scores.optional(),
    importance: z.number().min(0).max(1).optional(),
  }),
  rationale: z.string().max(600),
});

export const RejectEventOp = z.object({
  op: z.literal("reject-event"),
  eventId: z.string(),
  reason: z.string().max(600),
  contradictingEvidenceIds: z.array(z.string()).default([]),
});

export const RenameProjectOp = z.object({
  op: z.literal("rename-project"),
  projectId: z.string(),
  name: z.string().min(2).max(80),
  summary: z.string().max(600).optional(),
  rationale: z.string().max(600),
});

export const SetNarrativeOp = z.object({
  op: z.literal("set-narrative"),
  section: z.enum(["intro", "year-summary", "project-story", "looking-ahead"]),
  /** Project id for "project-story". */
  refId: z.string().optional(),
  text: z.string().min(1).max(900),
});

export const SetArchetypeOp = z.object({ op: z.literal("set-archetype"), archetype: Archetype });

export const PatchOperation = z.discriminatedUnion("op", [
  UpdateEventOp,
  AddEventOp,
  RejectEventOp,
  RenameProjectOp,
  SetNarrativeOp,
  SetArchetypeOp,
]);
export type PatchOperation = z.infer<typeof PatchOperation>;

export const IntelligencePatch = z.object({
  schemaVersion: z.literal("1.0.0"),
  patchId: z.string(),
  reportId: z.string(),
  /** The report version this patch was computed against (optimistic concurrency). */
  basedOnVersion: z.number().int().nonnegative(),
  provider: ProviderId,
  createdAt: IsoDateTime,
  /** Research topics (premium providers: <= 4). */
  topics: z.array(z.string()).max(8).default([]),
  operations: z.array(PatchOperation).max(60),
  evidence: z.array(Evidence).max(80).default([]),
  cost: CostRecord.optional(),
  notes: z.string().max(2000).default(""),
});
export type IntelligencePatch = z.infer<typeof IntelligencePatch>;
