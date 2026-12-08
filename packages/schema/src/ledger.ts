import { z } from "zod";
import {
  ChannelMessageRecord,
  ChatMessageRecord,
  FileRecord,
  IsoDate,
  IsoDateTime,
  MailRecord,
  MeetingRecord,
  MonthKey,
  SourceCoverage,
  SourceType,
  TaskRecord,
} from "./records";

export const SCHEMA_VERSION = "1.0.0" as const;

/** Where a fact came from. Drives badges in the UI and patch authorisation. */
export const Provenance = z.enum([
  "deterministic", // exact, conventional computation
  "heuristic", // deterministic but inferential (clustering, keyword rules)
  "included-ai", // licence-included Copilot capability
  "premium-ai", // metered capability (Cowork, Copilot harness, Copilot Credits)
  "user", // supplied or corrected by the employee
]);
export type Provenance = z.infer<typeof Provenance>;

/** The component that produced a finding or patch. */
export const ProviderId = z.enum([
  "analytics", // Version 0
  "copilot-studio-standard", // Version A: standard-harness agent
  "copilot-chat-api", // Version A: Microsoft 365 Copilot Chat API
  "copilot-retrieval-api", // Version A: Microsoft 365 Copilot Retrieval API
  "cowork", // Version B1
  "copilot-harness", // Version B2
  "copilot-orchestrator", // Microsoft 365 Copilot rewording a story through the Copilot add-on (apply_story_patch)
  "user",
]);
export type ProviderId = z.infer<typeof ProviderId>;

export const ProcessingMode = z.enum(["analytics", "standard", "premium-cowork", "premium-harness"]);
export type ProcessingMode = z.infer<typeof ProcessingMode>;

export const PROVIDER_PROVENANCE: Record<ProviderId, Provenance> = {
  analytics: "heuristic",
  "copilot-studio-standard": "included-ai",
  "copilot-chat-api": "included-ai",
  "copilot-retrieval-api": "included-ai",
  cowork: "premium-ai",
  "copilot-harness": "premium-ai",
  "copilot-orchestrator": "included-ai",
  user: "user",
};

export const ReportingPeriod = z.object({
  kind: z.enum(["calendar-year", "rolling-12-months", "custom"]),
  /** Inclusive start date in the user's time zone. */
  start: IsoDate,
  /** Inclusive end date in the user's time zone. */
  end: IsoDate,
  timeZone: z.string(),
  /** Display label, e.g. "2026", "Promotion period" or "March – August 2026". */
  label: z.string(),
  /** The person's own name for a custom period ("Promotion period"), when they gave one. */
  name: z.string().max(60).optional(),
});
export type ReportingPeriod = z.infer<typeof ReportingPeriod>;

export const User = z.object({
  id: z.string(),
  displayName: z.string(),
  firstName: z.string(),
  mail: z.string().optional(),
  timeZone: z.string(),
  locale: z.string().default("en-GB"),
  /** Domains considered internal for "external collaborator" labelling. */
  homeDomains: z.array(z.string()).default([]),
  /**
   * All of the user's own addresses (mail, UPN, otherMails, SMTP proxy addresses), lower-cased and
   * de-duplicated. A participant using any of them is you, never a collaborator. Optional in the type so
   * datasets stored before it existed still load.
   */
  aliases: z.array(z.string()).default([]).optional(),
});
export type User = z.infer<typeof User>;

export const ContentAccess = z.enum(["metadata-only", "metadata-and-snippets"]);
export type ContentAccess = z.infer<typeof ContentAccess>;

export const UserPreferences = z.object({
  userId: z.string(),
  sources: z.record(SourceType, z.boolean()).default({
    "mail-sent": true,
    "mail-received": true,
    calendar: true,
    "teams-chat": true,
    "teams-channel": false,
    files: true,
    planner: true,
    todo: true,
    transcript: false,
  }),
  contentAccess: ContentAccess.default("metadata-and-snippets"),
  excludedPeople: z.array(z.string()).default([]),
  excludedKeywords: z.array(z.string()).default([]),
  projectAliases: z.array(z.object({ alias: z.string(), project: z.string() })).default([]),
  afterHours: z
    .object({ startHour: z.number().int().min(0).max(23).default(18), endHour: z.number().int().min(0).max(23).default(8), includeWeekends: z.boolean().default(true) })
    .default({ startHour: 18, endHour: 8, includeWeekends: true }),
  showArchetype: z.boolean().default(true),
  showLookingAhead: z.boolean().default(true),
  invitationOptOut: z.boolean().default(false),
  invitationSnoozedUntil: IsoDateTime.optional(),
});
export type UserPreferences = z.infer<typeof UserPreferences>;

export const RunStatus = z.enum([
  "queued",
  "acquiring",
  "analysing",
  "enriching",
  "rendering",
  "complete",
  "failed",
  "cancelled",
]);
export type RunStatus = z.infer<typeof RunStatus>;

export const SourceCheckpoint = z.object({
  source: SourceType,
  /** Opaque continuation (Graph @odata.nextLink or deltaLink). */
  cursor: z.string().optional(),
  deltaLink: z.string().optional(),
  completedThrough: IsoDateTime.optional(),
  done: z.boolean().default(false),
  pages: z.number().int().default(0),
});
export type SourceCheckpoint = z.infer<typeof SourceCheckpoint>;

export const Run = z.object({
  id: z.string(),
  userId: z.string(),
  period: ReportingPeriod,
  mode: ProcessingMode,
  status: RunStatus,
  progress: z.object({ stage: z.string(), percent: z.number().min(0).max(100), message: z.string().optional() }),
  startedAt: IsoDateTime,
  updatedAt: IsoDateTime,
  completedAt: IsoDateTime.optional(),
  checkpoints: z.array(SourceCheckpoint).default([]),
  error: z.string().optional(),
  reportId: z.string().optional(),
});
export type Run = z.infer<typeof Run>;

export const AuthorRelationship = z.enum([
  "authored",
  "recipient",
  "organiser",
  "attendee",
  "mentioned",
  "modified",
  "created",
  "assigned",
  "other",
]);

export const Evidence = z.object({
  id: z.string(),
  sourceType: SourceType,
  /** Graph id (or synthetic id). Never a token. */
  sourceId: z.string(),
  title: z.string().optional(),
  authorRelationship: AuthorRelationship,
  occurredAt: IsoDateTime,
  /** Permitted deep link (Outlook/Teams/SharePoint webLink). Opened in the user's own context. */
  link: z.string().optional(),
  /** Minimal authorised excerpt, <= 280 chars. Absent in metadata-only mode. */
  excerpt: z.string().max(280).optional(),
  accessStatus: z.enum(["accessible", "restricted", "deleted", "unknown"]).default("accessible"),
  lastVerifiedAt: IsoDateTime,
  provider: ProviderId.default("analytics"),
});
export type Evidence = z.infer<typeof Evidence>;

export const Completeness = z.enum(["complete", "partial", "lower-bound", "estimate"]);
export type Completeness = z.infer<typeof Completeness>;

export const Metric = z.object({
  id: z.string(),
  label: z.string(),
  value: z.number(),
  unit: z.enum(["count", "hours", "minutes", "people", "percent", "days", "weeks", "month", "weekday", "hour-of-day", "ratio"]),
  /** Plain-language definition shown in the UI "how we counted" footnote. */
  definition: z.string(),
  period: z.object({ start: IsoDate, end: IsoDate }),
  sources: z.array(SourceType),
  calculation: z.string(),
  provenance: Provenance.default("deterministic"),
  completeness: Completeness,
  /** Optional categorical breakdown (e.g. month -> value). */
  breakdown: z.record(z.string(), z.number()).optional(),
  /** Optional label for a categorical value, e.g. peak month "March". */
  valueLabel: z.string().optional(),
});
export type Metric = z.infer<typeof Metric>;

export const Collaborator = z.object({
  id: z.string(),
  displayName: z.string(),
  email: z.string().optional(),
  isExternal: z.boolean().default(false),
  firstInteraction: IsoDateTime,
  lastInteraction: IsoDateTime,
  /** Direct interactions only (1:1 mail/chat, small meetings, replies), not mass invites. */
  directInteractions: z.number().int().nonnegative(),
  channels: z.object({ mail: z.number().int(), chat: z.number().int(), meetings: z.number().int(), channel: z.number().int().default(0), files: z.number().int().default(0) }),
  /** Number of distinct months with direct interaction. */
  activeMonths: z.number().int(),
  spanDays: z.number().int(),
  /** Time-distributed collaboration strength in [0,1]. */
  strength: z.number().min(0).max(1),
  isNew: z.boolean(),
  communityId: z.string().optional(),
  projectIds: z.array(z.string()).default([]),
});
export type Collaborator = z.infer<typeof Collaborator>;

export const CollaborationGraph = z.object({
  /** Edges between the user's collaborators (co-participation), used for the network scene. */
  edges: z.array(z.object({ source: z.string(), target: z.string(), weight: z.number() })),
  communities: z.array(z.object({ id: z.string(), label: z.string(), memberIds: z.array(z.string()) })),
});
export type CollaborationGraph = z.infer<typeof CollaborationGraph>;

export const Project = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(["inferred", "confirmed", "hidden", "merged"]),
  mergedInto: z.string().optional(),
  provenance: Provenance,
  aliases: z.array(z.string()).default([]),
  keywords: z.array(z.string()).default([]),
  codes: z.array(z.string()).default([]),
  firstActivity: IsoDateTime,
  lastActivity: IsoDateTime,
  activityByMonth: z.record(MonthKey, z.number()),
  totalActivity: z.number(),
  /** Share of all clustered activity, 0..1. */
  share: z.number().min(0).max(1),
  collaboratorIds: z.array(z.string()).default([]),
  evidenceIds: z.array(z.string()).default([]),
  signals: z.object({
    subjects: z.number().int().default(0),
    meetingSeries: z.number().int().default(0),
    channels: z.number().int().default(0),
    files: z.number().int().default(0),
    tasks: z.number().int().default(0),
    chats: z.number().int().default(0),
  }),
  /** Deterministic relevance in [0,1]. */
  score: z.number().min(0).max(1),
  summary: z.string().optional(),
});
export type Project = z.infer<typeof Project>;

export const Theme = z.object({
  id: z.string(),
  label: z.string(),
  keywords: z.array(z.string()),
  weight: z.number().min(0).max(1),
  trend: z.enum(["rising", "steady", "fading", "seasonal"]),
  byMonth: z.record(MonthKey, z.number()),
  provenance: Provenance.default("heuristic"),
});
export type Theme = z.infer<typeof Theme>;

export const EventType = z.enum([
  "go-live",
  "deployment",
  "launch",
  "completion",
  "approval",
  "sign-off",
  "contract-award",
  "delivery-milestone",
  "issue-resolution",
  "customer-feedback",
  "recognition",
  "promotion",
  "certification",
  "training",
  "decision",
  "business-outcome",
  "quantified-improvement",
  "savings",
  "revenue",
  "new-responsibility",
  "other",
]);
export type EventType = z.infer<typeof EventType>;

/** Linguistic status of the statement that produced the candidate. */
export const Assertion = z.enum(["completed", "planned", "proposed", "tentative", "negated", "unknown"]);
export type Assertion = z.infer<typeof Assertion>;

export const ConfidenceState = z.enum(["confirmed", "likely", "possible", "unverified", "contradicted"]);
export type ConfidenceState = z.infer<typeof ConfidenceState>;

export const VerificationState = z.enum(["unverified", "corroborated", "verified", "disputed", "rejected"]);
export type VerificationState = z.infer<typeof VerificationState>;

export const ReviewState = z.enum(["pending", "accepted", "edited", "hidden", "rejected"]);
export type ReviewState = z.infer<typeof ReviewState>;

export const ContributionLevel = z.enum(["led", "contributed", "participated", "mentioned", "unknown"]);
export type ContributionLevel = z.infer<typeof ContributionLevel>;

export const Quantity = z.object({ value: z.number(), unit: z.string(), text: z.string() });
export type Quantity = z.infer<typeof Quantity>;

export const DeterministicScores = z.object({
  milestone: z.number().min(0).max(1),
  contribution: z.number().min(0).max(1),
  corroboration: z.number().min(0).max(1),
  projectRelevance: z.number().min(0).max(1),
  quantitative: z.number().min(0).max(1),
  uniqueness: z.number().min(0).max(1),
  total: z.number().min(0).max(1),
});
export type DeterministicScores = z.infer<typeof DeterministicScores>;

export const ContextualScores = z.object({
  businessImpact: z.number().min(0).max(1),
  personalContribution: z.number().min(0).max(1),
  strategicSignificance: z.number().min(0).max(1),
  outcome: z.number().min(0).max(1),
  stakeholderRelevance: z.number().min(0).max(1),
  corroboration: z.number().min(0).max(1),
  novelty: z.number().min(0).max(1),
  total: z.number().min(0).max(1),
});
export type ContextualScores = z.infer<typeof ContextualScores>;

export const EventCandidate = z.object({
  id: z.string(),
  date: IsoDateTime,
  dateEnd: IsoDateTime.optional(),
  month: MonthKey,
  projectId: z.string().optional(),
  type: EventType,
  title: z.string(),
  description: z.string(),
  assertion: Assertion,
  contribution: ContributionLevel,
  personalContribution: z.string().optional(),
  documentedOutcome: z.string().optional(),
  businessImpact: z.string().optional(),
  quantities: z.array(Quantity).default([]),
  evidenceIds: z.array(z.string()).min(1),
  /** Distinct sources corroborating this event (after de-duplication). */
  sourceTypes: z.array(SourceType).default([]),
  scores: DeterministicScores,
  contextualScores: ContextualScores.optional(),
  /** Final importance in [0,1] used for ranking (deterministic or contextual). */
  importance: z.number().min(0).max(1),
  confidence: ConfidenceState,
  verification: VerificationState,
  provider: ProviderId,
  provenance: Provenance,
  uncertainties: z.array(z.string()).default([]),
  reviewState: ReviewState.default("pending"),
  /** De-duplication key: messages about the same achievement share a key. */
  clusterKey: z.string(),
  /** True when importance is high but confidence is weak: a premium research target. */
  researchCandidate: z.boolean().default(false),
  /** Matched signal phrases, for explainability. */
  signals: z.array(z.string()).default([]),
});
export type EventCandidate = z.infer<typeof EventCandidate>;

export const AchievementCategory = z.enum([
  "milestone",
  "problem-solved",
  "impact",
  "recognition",
  "growth",
  "unexpected",
]);
export type AchievementCategory = z.infer<typeof AchievementCategory>;

export const Achievement = z.object({
  id: z.string(),
  eventId: z.string(),
  rank: z.number().int().positive(),
  category: AchievementCategory,
  headline: z.string(),
  story: z.string(),
  provenance: Provenance,
});
export type Achievement = z.infer<typeof Achievement>;

export const TimelineEntry = z.object({
  id: z.string(),
  date: IsoDateTime,
  label: z.string(),
  kind: z.enum(["milestone", "achievement", "project-start", "project-peak", "new-collaborator", "recognition", "growth"]),
  refId: z.string().optional(),
});
export type TimelineEntry = z.infer<typeof TimelineEntry>;

export const Archetype = z.object({
  id: z.enum(["builder", "connector", "architect", "explorer", "problem-solver", "collaborator", "orchestrator", "finisher"]),
  label: z.string(),
  description: z.string(),
  /** Observable, work-only signals used. Never personality or sensitive attributes. */
  basis: z.array(z.string()),
});
export type Archetype = z.infer<typeof Archetype>;

export const NarrativeText = z.object({ text: z.string(), provider: ProviderId, provenance: Provenance });
export type NarrativeText = z.infer<typeof NarrativeText>;

export const Narrative = z.object({
  intro: NarrativeText.optional(),
  yearSummary: NarrativeText.optional(),
  projectStories: z.record(z.string(), NarrativeText).default({}),
  archetype: Archetype.optional(),
  lookingAhead: z.array(NarrativeText).default([]),
});
export type Narrative = z.infer<typeof Narrative>;

export const CostRecord = z.object({
  id: z.string(),
  runId: z.string(),
  provider: ProviderId,
  unit: z.enum(["copilot-credits", "gbp", "usd", "tokens", "requests", "none"]),
  quantity: z.number().nonnegative(),
  estimatedGbp: z.number().nonnegative(),
  /** True when measured from platform reporting; false when estimated. */
  observed: z.boolean(),
  notes: z.string().default(""),
  at: IsoDateTime,
});
export type CostRecord = z.infer<typeof CostRecord>;

export const Campaign = z.object({
  id: z.string(),
  name: z.string(),
  reportingYear: z.number().int(),
  startDate: IsoDate,
  endDate: IsoDate.optional(),
  targetGroupId: z.string().optional(),
  recipients: z.array(z.string()).default([]),
  invitationTitle: z.string(),
  invitationText: z.string(),
  reminders: z.object({ enabled: z.boolean(), afterDays: z.array(z.number().int().positive()).default([7]), max: z.number().int().min(0).default(1) }),
  status: z.enum(["draft", "active", "paused", "complete"]),
  sender: z.literal("workwrapped-standard-agent").default("workwrapped-standard-agent"),
  createdBy: z.string(),
  createdAt: IsoDateTime,
});
export type Campaign = z.infer<typeof Campaign>;

export const Invitation = z.object({
  id: z.string(),
  campaignId: z.string(),
  recipientId: z.string(),
  status: z.enum(["pending", "sent", "opened", "generated", "snoozed", "declined", "opted-out", "not-installed", "failed"]),
  sentAt: IsoDateTime.optional(),
  reminderCount: z.number().int().default(0),
  lastReminderAt: IsoDateTime.optional(),
  error: z.string().optional(),
});
export type Invitation = z.infer<typeof Invitation>;

/** Output of acquisition; input to analytics. Transient: never persisted beyond the run by default. */
export const Dataset = z.object({
  user: User,
  period: ReportingPeriod,
  acquiredAt: IsoDateTime,
  coverage: z.array(SourceCoverage),
  mail: z.array(MailRecord).default([]),
  meetings: z.array(MeetingRecord).default([]),
  chats: z.array(ChatMessageRecord).default([]),
  channelMessages: z.array(ChannelMessageRecord).default([]),
  files: z.array(FileRecord).default([]),
  tasks: z.array(TaskRecord).default([]),
});
export type Dataset = z.infer<typeof Dataset>;
