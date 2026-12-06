import {
  stableId,
  type ChannelMessageRecord,
  type ChatMessageRecord,
  type Evidence,
  type FileRecord,
  type MailRecord,
  type MeetingRecord,
  type SourceType,
  type TaskRecord,
} from "@workwrapped/schema";
import { memo, type AnalysisContext } from "./context";
import { cleanSubject, truncate } from "./text";
import { toMs } from "./time";

export type AnyRecord = MailRecord | MeetingRecord | ChatMessageRecord | ChannelMessageRecord | FileRecord | TaskRecord;

export const EXCERPT_MAX = 280;

export function recordTime(r: AnyRecord): string {
  switch (r.kind) {
    case "mail":
    case "chat":
    case "channel":
      return r.sentAt;
    case "meeting":
      return r.start;
    case "file":
      return r.modifiedAt;
    case "task":
      return r.completedAt ?? r.createdAt;
  }
}

/** Time of a record clamped into the period where possible (files/tasks may have an out-of-period field). */
export function recordMs(ctx: AnalysisContext, r: AnyRecord): number {
  const primary = toMs(recordTime(r));
  if (primary >= ctx.startMs && primary < ctx.endMs) return primary;
  const alt = r.kind === "file" || r.kind === "task" ? toMs(r.createdAt) : primary;
  return alt >= ctx.startMs && alt < ctx.endMs ? alt : primary;
}

export function sourceTypeOf(r: AnyRecord): SourceType {
  switch (r.kind) {
    case "mail":
      return r.direction === "sent" ? "mail-sent" : "mail-received";
    case "meeting":
      return "calendar";
    case "chat":
      return "teams-chat";
    case "channel":
      return "teams-channel";
    case "file":
      return "files";
    case "task":
      return r.source;
  }
}

export function recordTitle(r: AnyRecord): string {
  switch (r.kind) {
    case "mail":
      return cleanSubject(r.subject) || "(no subject)";
    case "meeting":
      return r.subject;
    case "chat":
      return r.topic ?? (r.chatType === "oneOnOne" ? "Teams 1:1 chat" : "Teams chat");
    case "channel":
      return r.subject ?? `${r.teamName} › ${r.channelName}`;
    case "file":
      return r.name;
    case "task":
      return r.title;
  }
}

export function recordLink(r: AnyRecord): string | undefined {
  return r.kind === "file" ? r.webUrl : r.webLink;
}

/** All in-period records by id. */
export function recordIndex(ctx: AnalysisContext): Map<string, AnyRecord> {
  return memo(ctx, "recordIndex", () => {
    const m = new Map<string, AnyRecord>();
    const rs = ctx.records;
    for (const list of [rs.mail, rs.meetings, rs.chats, rs.channel, rs.files, rs.tasks] as AnyRecord[][]) for (const r of list) m.set(r.id, r);
    return m;
  });
}

function relationship(ctx: AnalysisContext, r: AnyRecord): Evidence["authorRelationship"] {
  switch (r.kind) {
    case "mail": {
      if (r.direction === "sent") return "authored";
      const direct = [...r.to, ...r.cc].some((p) => ctx.people.isMe(p));
      return direct ? "recipient" : "mentioned";
    }
    case "meeting":
      return r.isOrganizer || r.responseStatus === "organizer" ? "organiser" : "attendee";
    case "chat":
      return r.isFromMe ? "authored" : "recipient";
    case "channel":
      return r.isFromMe ? "authored" : "other";
    case "file":
      return r.createdByMe ? "created" : r.lastModifiedByMe ? "modified" : "other";
    case "task":
      return "assigned";
  }
}

/** Build an Evidence record. Excerpts are only attached when snippet access is allowed. */
export function evidenceFromRecord(ctx: AnalysisContext, r: AnyRecord, excerpt?: string): Evidence {
  const ev: Evidence = {
    id: stableId("evd", sourceTypeOf(r), r.id),
    sourceType: sourceTypeOf(r),
    sourceId: r.id,
    title: truncate(recordTitle(r), 200),
    authorRelationship: relationship(ctx, r),
    occurredAt: new Date(recordMs(ctx, r)).toISOString(),
    accessStatus: "accessible",
    lastVerifiedAt: ctx.now,
    provider: "analytics",
  };
  const link = recordLink(r);
  if (link) ev.link = link;
  if (excerpt && ctx.snippets) ev.excerpt = truncate(excerpt, EXCERPT_MAX);
  return ev;
}
