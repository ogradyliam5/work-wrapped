import { z } from "zod";

/**
 * Normalised Microsoft 365 records.
 *
 * These are produced by the acquisition layer (@workwrapped/graph) or by the
 * synthetic generator (@workwrapped/demo-data) and consumed by the deterministic
 * analytics engine. They are metadata-first: bodies/excerpts are optional and only
 * populated when the user opts in to "metadata-and-snippets" content access.
 */

export const IsoDateTime = z.string().datetime({ offset: true });
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
export const MonthKey = z.string().regex(/^\d{4}-\d{2}$/, "Expected YYYY-MM");

export const SourceType = z.enum([
  "mail-sent",
  "mail-received",
  "calendar",
  "teams-chat",
  "teams-channel",
  "files",
  "planner",
  "todo",
  "transcript",
]);
export type SourceType = z.infer<typeof SourceType>;

export const PersonKind = z.enum(["person", "bot", "group", "service", "organisation", "unknown"]);
export type PersonKind = z.infer<typeof PersonKind>;

export const Person = z.object({
  /** Entra object id when known. */
  id: z.string().optional(),
  email: z.string().optional(),
  name: z.string(),
  kind: PersonKind.default("person"),
  /** True when this person is the report owner. */
  isMe: z.boolean().optional(),
});
export type Person = z.infer<typeof Person>;

export const MailRecord = z.object({
  kind: z.literal("mail"),
  id: z.string(),
  conversationId: z.string().optional(),
  subject: z.string(),
  sentAt: IsoDateTime,
  direction: z.enum(["sent", "received"]),
  from: Person,
  to: z.array(Person).default([]),
  cc: z.array(Person).default([]),
  /** Only present with snippet-level consent. Max ~255 chars from Graph bodyPreview. */
  bodyPreview: z.string().optional(),
  importance: z.enum(["low", "normal", "high"]).optional(),
  hasAttachments: z.boolean().default(false),
  isDraft: z.boolean().optional(),
  isAutomated: z.boolean().optional(),
  webLink: z.string().optional(),
  categories: z.array(z.string()).optional(),
});
export type MailRecord = z.infer<typeof MailRecord>;

export const ResponseStatus = z.enum([
  "organizer",
  "accepted",
  "tentativelyAccepted",
  "declined",
  "notResponded",
  "none",
]);

export const MeetingRecord = z.object({
  kind: z.literal("meeting"),
  id: z.string(),
  iCalUId: z.string().optional(),
  seriesMasterId: z.string().optional(),
  type: z.enum(["singleInstance", "occurrence", "exception", "seriesMaster"]).default("singleInstance"),
  subject: z.string(),
  start: IsoDateTime,
  end: IsoDateTime,
  /** IANA zone the event was authored in (informational; start/end carry offsets). */
  originalTimeZone: z.string().optional(),
  isAllDay: z.boolean().default(false),
  isCancelled: z.boolean().default(false),
  isOrganizer: z.boolean().default(false),
  responseStatus: ResponseStatus.default("none"),
  showAs: z.enum(["free", "tentative", "busy", "oof", "workingElsewhere", "unknown"]).optional(),
  organizer: Person.optional(),
  attendees: z.array(Person.extend({ response: ResponseStatus.optional(), type: z.enum(["required", "optional", "resource"]).optional() })).default([]),
  isOnlineMeeting: z.boolean().default(false),
  hasTranscript: z.boolean().optional(),
  bodyPreview: z.string().optional(),
  webLink: z.string().optional(),
  categories: z.array(z.string()).optional(),
});
export type MeetingRecord = z.infer<typeof MeetingRecord>;

export const ChatMessageRecord = z.object({
  kind: z.literal("chat"),
  id: z.string(),
  chatId: z.string(),
  chatType: z.enum(["oneOnOne", "group", "meeting", "unknown"]),
  topic: z.string().optional(),
  sentAt: IsoDateTime,
  from: Person,
  isFromMe: z.boolean(),
  members: z.array(Person).optional(),
  /** Plain-text, truncated. Only with snippet-level consent. */
  text: z.string().optional(),
  messageType: z.enum(["message", "systemEventMessage", "unknown"]).default("message"),
  webLink: z.string().optional(),
});
export type ChatMessageRecord = z.infer<typeof ChatMessageRecord>;

export const ChannelMessageRecord = z.object({
  kind: z.literal("channel"),
  id: z.string(),
  teamId: z.string().optional(),
  teamName: z.string(),
  channelId: z.string().optional(),
  channelName: z.string(),
  sentAt: IsoDateTime,
  from: Person,
  isFromMe: z.boolean(),
  subject: z.string().optional(),
  text: z.string().optional(),
  replyToId: z.string().optional(),
  webLink: z.string().optional(),
});
export type ChannelMessageRecord = z.infer<typeof ChannelMessageRecord>;

/** Where a file lives. Teams files are stored in the team's SharePoint site. */
export const FileLocation = z.enum(["onedrive", "sharepoint", "teams", "unknown"]);
export type FileLocation = z.infer<typeof FileLocation>;

export const FileRecord = z.object({
  kind: z.literal("file"),
  id: z.string(),
  name: z.string(),
  path: z.string().default(""),
  createdAt: IsoDateTime,
  modifiedAt: IsoDateTime,
  createdByMe: z.boolean(),
  lastModifiedByMe: z.boolean(),
  location: FileLocation.default("unknown"),
  siteName: z.string().optional(),
  webUrl: z.string().optional(),
  size: z.number().optional(),
  /** True when the record came from search (non-exhaustive) rather than enumeration. */
  fromSearch: z.boolean().optional(),
  /** Name of the folder the file sits in (from its URL), e.g. "Board pack" — a project signal. */
  folder: z.string().optional(),
  /**
   * The AI tool that produced the file, when its location says so: Microsoft 365 Copilot Chat
   * saves to "Microsoft Copilot Chat Files"; Cowork works in "Documents/Cowork/Tasks/<task>".
   */
  madeWith: z.enum(["copilot-chat", "cowork"]).optional(),
  /** For Cowork output: the task folder's name, which describes the piece of work. */
  coworkTask: z.string().optional(),
});
export type FileRecord = z.infer<typeof FileRecord>;

export const TaskRecord = z.object({
  kind: z.literal("task"),
  id: z.string(),
  source: z.enum(["planner", "todo"]),
  title: z.string(),
  createdAt: IsoDateTime,
  completedAt: IsoDateTime.optional(),
  dueAt: IsoDateTime.optional(),
  status: z.enum(["notStarted", "inProgress", "completed", "waitingOnOthers", "deferred"]),
  containerName: z.string().optional(),
  webLink: z.string().optional(),
});
export type TaskRecord = z.infer<typeof TaskRecord>;

export const NormalisedRecord = z.discriminatedUnion("kind", [
  MailRecord,
  MeetingRecord,
  ChatMessageRecord,
  ChannelMessageRecord,
  FileRecord,
  TaskRecord,
]);
export type NormalisedRecord = z.infer<typeof NormalisedRecord>;

export const CoverageStatus = z.enum([
  "complete",
  "partial",
  "unavailable",
  "not-requested",
  "denied",
  "error",
]);
export type CoverageStatus = z.infer<typeof CoverageStatus>;

export const SourceCoverage = z.object({
  source: SourceType,
  status: CoverageStatus,
  recordsRetrieved: z.number().int().nonnegative(),
  earliestRecord: IsoDateTime.optional(),
  latestRecord: IsoDateTime.optional(),
  /** True when the earliest retained record is materially later than the period start. */
  retentionGapDetected: z.boolean().default(false),
  /** Graph permission(s) this source depends on. */
  permissions: z.array(z.string()).default([]),
  /** True when retrieval was exhaustive enumeration; false for search/sampled sources. */
  exhaustive: z.boolean().default(true),
  notes: z.array(z.string()).default([]),
});
export type SourceCoverage = z.infer<typeof SourceCoverage>;
