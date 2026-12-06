import type { Metric, SourceType } from "@workwrapped/schema";

/**
 * The metrics the story planner reads, by canonical id. The analytics engine should emit
 * these ids; a few common spellings are accepted too (ids are compared case- and
 * punctuation-insensitively, so "mail.sent", "mail_sent" and "mailSent" all match).
 *
 * `source` is the source that must be available (not denied/unavailable/disabled) for the
 * metric to be used at all.
 */
export const STORY_METRICS = {
  mailSent: { id: "mail.sent", aliases: ["email.sent", "emails.sent", "mail.sentCount"], source: "mail-sent" },
  chatSent: { id: "chat.sent", aliases: ["chats.sent", "teams.chat.sent", "chat.messagesSent"], source: "teams-chat" },
  channelPosts: { id: "channel.posts", aliases: ["channel.messages", "teams.channel.posts", "channel.sent"], source: "teams-channel" },
  meetingCount: { id: "meetings.count", aliases: ["meetings.scheduled", "calendar.meetings", "meeting.count"], source: "calendar" },
  meetingHours: { id: "meetings.hours", aliases: ["meetings.scheduledHours", "calendar.hours", "meeting.hours"], source: "calendar" },
  meetingSeries: { id: "meetings.recurringSeries", aliases: ["meetings.series", "calendar.recurringSeries"], source: "calendar" },
  meetingsOrganised: { id: "meetings.organised", aliases: ["meetings.organized", "calendar.organised", "calendar.organized"], source: "calendar" },
  filesTouched: { id: "files.touched", aliases: ["files.edited", "files.modified", "files.authored"], source: "files" },
  filesCreated: { id: "files.created", aliases: ["files.new"], source: "files" },
  filesByType: { id: "files.byType", aliases: ["files.types", "files.byFamily"], source: "files" },
  filesByLocation: { id: "files.byLocation", aliases: ["files.locations"], source: "files" },
  filesTopSites: { id: "files.topSites", aliases: ["files.sites"], source: "files" },
  filesMadeWithAi: { id: "files.madeWithAi", aliases: ["files.ai", "files.aiMade"], source: "files" },
  coworkTasks: { id: "cowork.tasks", aliases: ["files.coworkTasks", "cowork.taskCount"], source: "files" },
  tasksCompleted: { id: "tasks.completed", aliases: ["planner.completed", "todo.completed"], source: undefined },
  collaboratorsTotal: { id: "collaborators.total", aliases: ["collaborators.count", "people.collaborators"], source: undefined },
  collaboratorsNew: { id: "collaborators.new", aliases: ["people.new", "collaborators.newCount"], source: undefined },
  activityByMonth: { id: "activity.byMonth", aliases: ["activity.monthly", "activity.peakMonth", "rhythm.byMonth"], source: undefined },
  activityByWeekday: { id: "activity.byWeekday", aliases: ["activity.weekday", "activity.peakWeekday", "rhythm.byWeekday"], source: undefined },
} as const satisfies Record<string, { id: string; aliases: readonly string[]; source: SourceType | undefined }>;

export type StoryMetricKey = keyof typeof STORY_METRICS;

/** Canonical metric ids consumed by the planner (handy for the analytics engine). */
export const STORY_METRIC_IDS: Record<StoryMetricKey, string> = Object.fromEntries(
  Object.entries(STORY_METRICS).map(([k, v]) => [k, v.id]),
) as Record<StoryMetricKey, string>;

export const normaliseMetricId = (id: string) => id.toLowerCase().replace(/[^a-z0-9]/g, "");

export function findMetric(metrics: readonly Metric[], key: StoryMetricKey): Metric | undefined {
  const spec = STORY_METRICS[key];
  const wanted = [spec.id, ...spec.aliases].map(normaliseMetricId);
  for (const w of wanted) {
    const hit = metrics.find((m) => normaliseMetricId(m.id) === w);
    if (hit) return hit;
  }
  return undefined;
}
