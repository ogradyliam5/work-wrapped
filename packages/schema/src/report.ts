import { z } from "zod";
import { IsoDateTime, SourceCoverage } from "./records";
import {
  Achievement,
  Collaborator,
  CollaborationGraph,
  CostRecord,
  Evidence,
  EventCandidate,
  Metric,
  Narrative,
  ProcessingMode,
  Project,
  ProviderId,
  ReportingPeriod,
  Theme,
  TimelineEntry,
  User,
} from "./ledger";
import { WrappedSlide } from "./slides";

/** The shared annual intelligence ledger: the single structured artefact every component reads. */
export const WrappedReport = z.object({
  schemaVersion: z.literal("1.0.0"),
  reportId: z.string(),
  runId: z.string(),
  /** Monotonic; incremented each time a patch or user review is applied. */
  version: z.number().int().nonnegative(),
  user: User,
  period: ReportingPeriod,
  mode: ProcessingMode,
  /** Where the story was built: in the person's browser ("device", the default when absent) or by the Copilot add-on ("server"). */
  builtOn: z.enum(["device", "server"]).optional(),
  providersApplied: z.array(ProviderId),
  generatedAt: IsoDateTime,
  updatedAt: IsoDateTime,
  coverage: z.array(SourceCoverage),
  metrics: z.array(Metric),
  collaborators: z.array(Collaborator),
  collaborationGraph: CollaborationGraph,
  projects: z.array(Project),
  themes: z.array(Theme),
  events: z.array(EventCandidate),
  achievements: z.array(Achievement),
  timeline: z.array(TimelineEntry),
  narrative: Narrative,
  evidence: z.array(Evidence),
  slides: z.array(WrappedSlide),
  appliedPatchIds: z.array(z.string()).default([]),
  costs: z.array(CostRecord).default([]),
  /** Pipeline funnel counts for transparency (raw -> candidates -> highlights). */
  funnel: z.object({
    rawRecords: z.number().int(),
    candidateEvents: z.number().int(),
    significantCandidates: z.number().int(),
    highlights: z.number().int(),
    researchCandidates: z.number().int(),
  }),
});
export type WrappedReport = z.infer<typeof WrappedReport>;

/** A portable, share-safe projection the user explicitly approved (no evidence excerpts or links). */
export const ShareBundle = z.object({
  schemaVersion: z.literal("1.0.0"),
  reportId: z.string(),
  createdAt: IsoDateTime,
  firstName: z.string(),
  periodLabel: z.string(),
  slides: z.array(WrappedSlide),
});
export type ShareBundle = z.infer<typeof ShareBundle>;
