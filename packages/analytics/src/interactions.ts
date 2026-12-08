import type { MeetingRecord } from "@workwrapped/schema";
import { memo, type AnalysisContext } from "./context";
import type { PersonRef } from "./people";
import { normaliseSubject } from "./text";
import { DAY_MS, toMs } from "./time";

export type InteractionChannel = "mail" | "chat" | "meetings" | "channel";

/** One person appearing in one record. `direct` follows the rules in docs/metrics.md. */
export interface Interaction {
  key: string;
  ms: number;
  channel: InteractionChannel;
  recordId: string;
  direct: boolean;
  inPeriod: boolean;
}

/** Small-thread limit: being on To of a thread with at most this many recipients is direct. */
export const SMALL_THREAD_RECIPIENTS = 6;
/** Meetings with at most this many attendees (including the user) are direct. */
export const SMALL_MEETING_ATTENDEES = 8;
/** Contexts larger than this are broadcasts. */
export const LARGE_CONTEXT = 15;

/** Scheduled meetings that count: not cancelled, not declined, not all-day/OOF, not a series master. */
export function isCountedMeeting(m: MeetingRecord): boolean {
  if (m.isCancelled || m.isAllDay || m.type === "seriesMaster") return false;
  if (m.responseStatus === "declined" || m.showAs === "oof") return false;
  return toMs(m.end) > toMs(m.start);
}

export function isAttending(m: MeetingRecord): boolean {
  return m.isOrganizer || m.responseStatus === "organizer" || m.responseStatus === "accepted";
}

export function conversationKey(m: { conversationId?: string; subject: string }): string {
  return m.conversationId ?? `subj:${normaliseSubject(m.subject)}`;
}

/** Unique counted meetings in a list (dedupe by id and by iCalUId+start). */
export function dedupeMeetings(list: readonly MeetingRecord[]): MeetingRecord[] {
  const seen = new Set<string>();
  const out: MeetingRecord[] = [];
  for (const m of list) {
    const k1 = `id:${m.id}`;
    const k2 = m.iCalUId ? `ical:${m.iCalUId}|${m.start}` : undefined;
    if (seen.has(k1) || (k2 && seen.has(k2))) continue;
    seen.add(k1);
    if (k2) seen.add(k2);
    out.push(m);
  }
  return out;
}

export function countedMeetings(ctx: AnalysisContext): MeetingRecord[] {
  return memo(ctx, "countedMeetings", () => dedupeMeetings(ctx.records.meetings.filter(isCountedMeeting)));
}

/**
 * Every person/record pair across mail, chat, meetings and channels (all retained data, not only the
 * period), flagged direct or indirect. Bots, groups, excluded people and the user are never included.
 */
export function collectInteractions(ctx: AnalysisContext): Interaction[] {
  return memo(ctx, "interactions", () => {
    const { people } = ctx;
    const out: Interaction[] = [];
    const inPeriod = (ms: number) => ms >= ctx.startMs && ms < ctx.endMs;
    const push = (ref: PersonRef, ms: number, channel: InteractionChannel, recordId: string, direct: boolean, seen: Map<string, Interaction>) => {
      if (!people.isCollaboratorCandidate(ref)) return;
      const prev = seen.get(ref.key);
      if (prev) {
        prev.direct = prev.direct || direct;
        return;
      }
      const it: Interaction = { key: ref.key, ms, channel, recordId, direct, inPeriod: inPeriod(ms) };
      seen.set(ref.key, it);
      out.push(it);
    };

    // ---- Mail ----
    const convSenders = new Map<string, Set<string>>();
    const convMine = new Set<string>();
    /** Everyone you've written to (any retained mail): inbound mail is collaboration only with them. */
    const wroteTo = new Set<string>();
    for (const m of ctx.allRecords.mail) {
      const ck = conversationKey(m);
      const from = people.resolve(m.from);
      if (from.isMe || m.direction === "sent") {
        convMine.add(ck);
        for (const p of [...m.to, ...m.cc]) wroteTo.add(people.resolve(p).key);
      } else {
        let s = convSenders.get(ck);
        if (!s) convSenders.set(ck, (s = new Set()));
        s.add(from.key);
      }
    }
    for (const m of ctx.allRecords.mail) {
      const ms = toMs(m.sentAt);
      const ck = conversationKey(m);
      const from = people.resolve(m.from);
      const to = m.to.map((p) => people.resolve(p));
      const cc = m.cc.map((p) => people.resolve(p));
      const recipientCount = to.length + cc.length;
      const hasGroup = [...to, ...cc].some((r) => r.isGroup);
      const seen = new Map<string, Interaction>();
      const fromMe = from.isMe || m.direction === "sent";
      if (fromMe) {
        const toKeys = new Set(to.map((r) => r.key));
        for (const r of [...to, ...cc]) {
          if (r.isMe) continue;
          const onTo = toKeys.has(r.key);
          const replyInShared = convSenders.get(ck)?.has(r.key) === true && recipientCount <= LARGE_CONTEXT;
          const direct = !hasGroup && ((recipientCount <= SMALL_THREAD_RECIPIENTS && onTo) || replyInShared);
          push(r, ms, "mail", m.id, direct, seen);
        }
      } else {
        if (from.nonPerson || from.excluded || m.isAutomated) continue;
        const meOnTo = to.some((r) => r.isMe);
        const meAny = meOnTo || cc.some((r) => r.isMe);
        const shared = convMine.has(ck) && meAny && recipientCount <= LARGE_CONTEXT;
        // Being on the To line is direct only with someone you've also written to; otherwise
        // newsletters, notetakers and cold mail would rank as the people you worked with.
        const direct = !hasGroup && ((meOnTo && recipientCount <= SMALL_THREAD_RECIPIENTS && wroteTo.has(from.key)) || shared);
        push(from, ms, "mail", m.id, direct, seen);
        for (const r of [...to, ...cc]) if (!r.isMe) push(r, ms, "mail", m.id, false, seen);
      }
    }

    // ---- Chats ----
    const chatMembers = new Map<string, Map<string, PersonRef>>();
    const chatMine = new Set<string>();
    const chatType = new Map<string, string>();
    for (const c of ctx.allRecords.chats) {
      let mem = chatMembers.get(c.chatId);
      if (!mem) chatMembers.set(c.chatId, (mem = new Map()));
      chatType.set(c.chatId, c.chatType);
      for (const p of c.members ?? []) {
        const r = people.resolve(p);
        mem.set(r.key, r);
      }
      const f = people.resolve(c.from);
      mem.set(f.key, f);
      if (c.isFromMe || f.isMe) chatMine.add(c.chatId);
    }
    for (const c of ctx.allRecords.chats) {
      if (c.messageType === "systemEventMessage") continue;
      const ms = toMs(c.sentAt);
      const mem = chatMembers.get(c.chatId)!;
      const others = [...mem.values()].filter((r) => !r.isMe);
      const memberCount = others.length + 1;
      const oneOnOne = chatType.get(c.chatId) === "oneOnOne";
      const from = people.resolve(c.from);
      const seen = new Map<string, Interaction>();
      if (c.isFromMe || from.isMe) {
        const direct = oneOnOne || others.length <= SMALL_THREAD_RECIPIENTS;
        if (memberCount <= LARGE_CONTEXT + 1 || oneOnOne) for (const r of others) push(r, ms, "chat", c.id, direct, seen);
      } else {
        const direct = oneOnOne || memberCount <= SMALL_THREAD_RECIPIENTS + 1 || (memberCount <= LARGE_CONTEXT + 1 && chatMine.has(c.chatId));
        push(from, ms, "chat", c.id, direct, seen);
      }
    }

    // ---- Meetings ----
    for (const m of dedupeMeetings(ctx.allRecords.meetings.filter(isCountedMeeting))) {
      const ms = toMs(m.start);
      const attending = isAttending(m);
      const atts = m.attendees.filter((a) => a.type !== "resource");
      const refs = new Map<string, { ref: PersonRef; declined: boolean }>();
      for (const a of atts) {
        const r = people.resolve(a);
        refs.set(r.key, { ref: r, declined: a.response === "declined" });
      }
      if (m.organizer) {
        const o = people.resolve(m.organizer);
        if (!refs.has(o.key)) refs.set(o.key, { ref: o, declined: false });
      }
      const meListed = [...refs.values()].some((x) => x.ref.isMe);
      const total = refs.size + (meListed ? 0 : 1);
      const hasGroup = [...refs.values()].some((x) => x.ref.isGroup);
      const direct = attending && !hasGroup && total <= SMALL_MEETING_ATTENDEES;
      const seen = new Map<string, Interaction>();
      for (const { ref, declined } of refs.values()) {
        if (ref.isMe || declined) continue;
        push(ref, ms, "meetings", m.id, direct, seen);
      }
    }

    // ---- Channels (only explicit replies are direct) ----
    const byId = new Map(ctx.allRecords.channel.map((c) => [c.id, c] as const));
    const myChannels = new Set(ctx.allRecords.channel.filter((c) => c.isFromMe).map((c) => `${c.teamName}/${c.channelName}`));
    for (const c of ctx.allRecords.channel) {
      const ms = toMs(c.sentAt);
      const from = people.resolve(c.from);
      const parent = c.replyToId ? byId.get(c.replyToId) : undefined;
      const seen = new Map<string, Interaction>();
      if (c.isFromMe || from.isMe) {
        if (parent && !parent.isFromMe) push(people.resolve(parent.from), ms, "channel", c.id, true, seen);
      } else {
        const direct = !!parent && parent.isFromMe;
        if (direct || myChannels.has(`${c.teamName}/${c.channelName}`)) push(from, ms, "channel", c.id, direct, seen);
      }
    }

    out.sort((a, b) => a.ms - b.ms || a.recordId.localeCompare(b.recordId) || a.key.localeCompare(b.key));
    return out;
  });
}

/** Start of retained interaction data (earliest coverage record, else earliest interaction). */
export function retainedStart(ctx: AnalysisContext): number {
  let min = Number.POSITIVE_INFINITY;
  for (const s of ["mail-sent", "mail-received", "calendar", "teams-chat", "teams-channel"] as const) {
    const c = ctx.coverage.get(s);
    if (c?.earliestRecord && (c.status === "complete" || c.status === "partial")) min = Math.min(min, toMs(c.earliestRecord));
  }
  if (!Number.isFinite(min)) {
    const first = collectInteractions(ctx)[0];
    min = first ? first.ms : ctx.startMs;
  }
  return min;
}

export function baselineEnd(ctx: AnalysisContext): number {
  return retainedStart(ctx) + ctx.options.thresholds.newCollaboratorBaselineDays * DAY_MS;
}
