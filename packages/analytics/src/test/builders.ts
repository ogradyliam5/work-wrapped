/** Small hand-built fixtures for unit tests. */
import type {
  ChannelMessageRecord,
  ChatMessageRecord,
  Dataset,
  FileRecord,
  MailRecord,
  MeetingRecord,
  Person,
  SourceCoverage,
  SourceType,
  TaskRecord,
} from "@workwrapped/schema";

export const ME: Person = { id: "aad-me", email: "niamh.kelly@contoso.com", name: "Niamh Kelly", kind: "person", isMe: true };

export function person(key: string, opts: { domain?: string; kind?: Person["kind"]; email?: string; name?: string } = {}): Person {
  const name = opts.name ?? key.charAt(0).toUpperCase() + key.slice(1) + " Tester";
  return { id: `aad-${key}`, email: opts.email ?? `${key}@${opts.domain ?? "contoso.com"}`, name, kind: opts.kind ?? "person" };
}

let seq = 0;
const nextId = (p: string) => `${p}-${++seq}`;

export function mail(a: {
  at: string;
  from?: Person;
  to?: Person[];
  cc?: Person[];
  subject: string;
  body?: string;
  direction?: "sent" | "received";
  conversationId?: string;
  isAutomated?: boolean;
  importance?: "high";
  id?: string;
}): MailRecord {
  const direction = a.direction ?? (a.from && a.from !== ME ? "received" : "sent");
  return {
    kind: "mail",
    id: a.id ?? nextId("mail"),
    conversationId: a.conversationId,
    subject: a.subject,
    sentAt: a.at,
    direction,
    from: a.from ?? ME,
    to: a.to ?? [ME],
    cc: a.cc ?? [],
    bodyPreview: a.body,
    importance: a.importance ?? "normal",
    hasAttachments: false,
    isAutomated: a.isAutomated,
    webLink: `https://example.test/mail/${seq}`,
  };
}

export function meeting(a: {
  start: string;
  minutes?: number;
  end?: string;
  subject: string;
  attendees?: Person[];
  response?: MeetingRecord["responseStatus"];
  isOrganizer?: boolean;
  cancelled?: boolean;
  allDay?: boolean;
  showAs?: MeetingRecord["showAs"];
  seriesMasterId?: string;
  type?: MeetingRecord["type"];
  organizer?: Person;
  id?: string;
}): MeetingRecord {
  const end = a.end ?? new Date(Date.parse(a.start) + (a.minutes ?? 30) * 60_000).toISOString();
  return {
    kind: "meeting",
    id: a.id ?? nextId("evt"),
    seriesMasterId: a.seriesMasterId,
    type: a.type ?? (a.seriesMasterId ? "occurrence" : "singleInstance"),
    subject: a.subject,
    start: a.start,
    end,
    isAllDay: a.allDay ?? false,
    isCancelled: a.cancelled ?? false,
    isOrganizer: a.isOrganizer ?? false,
    responseStatus: a.response ?? (a.isOrganizer ? "organizer" : "accepted"),
    showAs: a.showAs ?? "busy",
    organizer: a.organizer ?? (a.isOrganizer ? ME : undefined),
    attendees: [...(a.attendees ?? []).map((p) => ({ ...p, response: "accepted" as const, type: "required" as const })), { ...ME, response: "accepted" as const }],
    isOnlineMeeting: true,
    webLink: `https://example.test/event/${seq}`,
  };
}

export function chat(a: { at: string; chatId: string; from: Person; members: Person[]; text?: string; topic?: string; chatType?: ChatMessageRecord["chatType"] }): ChatMessageRecord {
  const members = a.members.includes(ME) ? a.members : [ME, ...a.members];
  return {
    kind: "chat",
    id: nextId("chat"),
    chatId: a.chatId,
    chatType: a.chatType ?? (members.length === 2 ? "oneOnOne" : "group"),
    topic: a.topic,
    sentAt: a.at,
    from: a.from,
    isFromMe: a.from === ME,
    members,
    text: a.text,
    messageType: "message",
    webLink: `https://example.test/chat/${seq}`,
  };
}

export function channelMsg(a: { at: string; team: string; channel: string; from: Person; text?: string; subject?: string; replyToId?: string; id?: string }): ChannelMessageRecord {
  return {
    kind: "channel",
    id: a.id ?? nextId("chan"),
    teamName: a.team,
    channelName: a.channel,
    sentAt: a.at,
    from: a.from,
    isFromMe: a.from === ME,
    subject: a.subject,
    text: a.text,
    replyToId: a.replyToId,
    webLink: `https://example.test/channel/${seq}`,
  };
}

export function file(a: { name: string; created: string; modified?: string; byMe?: boolean; createdByMe?: boolean; site?: string; fromSearch?: boolean }): FileRecord {
  return {
    kind: "file",
    id: nextId("file"),
    name: a.name,
    path: a.site ? `/sites/${a.site}/Shared Documents` : "/personal/me/Documents",
    createdAt: a.created,
    modifiedAt: a.modified ?? a.created,
    createdByMe: a.createdByMe ?? a.byMe ?? true,
    lastModifiedByMe: a.byMe ?? true,
    location: a.site ? "sharepoint" : "onedrive",
    siteName: a.site,
    webUrl: `https://example.test/file/${seq}`,
    fromSearch: a.fromSearch,
  };
}

export function task(a: { title: string; created: string; completed?: string; container?: string; source?: "planner" | "todo" }): TaskRecord {
  return {
    kind: "task",
    id: nextId("task"),
    source: a.source ?? "planner",
    title: a.title,
    createdAt: a.created,
    completedAt: a.completed,
    status: a.completed ? "completed" : "inProgress",
    containerName: a.container,
  };
}

const ALL: SourceType[] = ["mail-sent", "mail-received", "calendar", "teams-chat", "teams-channel", "files", "planner", "todo"];

export function dataset(
  parts: Partial<Pick<Dataset, "mail" | "meetings" | "chats" | "channelMessages" | "files" | "tasks">> & {
    start?: string;
    end?: string;
    timeZone?: string;
    coverage?: Partial<Record<SourceType, Partial<SourceCoverage>>>;
  } = {},
): Dataset {
  const start = parts.start ?? "2026-01-01";
  const end = parts.end ?? "2026-12-31";
  const tz = parts.timeZone ?? "Europe/Dublin";
  return {
    user: { id: "aad-me", displayName: "Niamh Kelly", firstName: "Niamh", mail: "niamh.kelly@contoso.com", timeZone: tz, locale: "en-IE", homeDomains: ["contoso.com"] },
    period: { kind: "calendar-year", start, end, timeZone: tz, label: start.slice(0, 4) },
    acquiredAt: `${end}T18:00:00.000Z`,
    coverage: ALL.map((source) => ({
      source,
      status: "complete",
      recordsRetrieved: 0,
      earliestRecord: `${start}T00:00:00.000Z`,
      retentionGapDetected: false,
      permissions: [],
      exhaustive: true,
      notes: [],
      ...(parts.coverage?.[source] ?? {}),
    })),
    mail: parts.mail ?? [],
    meetings: parts.meetings ?? [],
    chats: parts.chats ?? [],
    channelMessages: parts.channelMessages ?? [],
    files: parts.files ?? [],
    tasks: parts.tasks ?? [],
  };
}
