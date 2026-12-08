import type { AadUserConversationMember, Chat, ChatMessage } from "@microsoft/microsoft-graph-types";
import type { ChannelMessageRecord, ChatMessageRecord, Person, User } from "@workwrapped/schema";
import { batchItemError, GraphError } from "../client";
import { makePerson, personFromIdentitySet } from "../people";
import { stripHtml, truncate } from "../util";
import { ceilingNote, inPeriod, odataDate, parseCursor, query, type SourceContext, type SourceOutcome } from "./context";

/** Only real user/app messages count; system events (member added, call ended...) are skipped. */
function isCountable(m: ChatMessage): boolean {
  return (m.messageType ?? "message") === "message" && !m.deletedDateTime;
}

function messageText(m: ChatMessage, max: number): string | undefined {
  const content = m.body?.content;
  if (!content) return undefined;
  const text = m.body?.contentType === "text" ? content.trim() : stripHtml(content);
  return text ? truncate(text, max) : undefined;
}

const CHAT_TYPES = new Set(["oneOnOne", "group", "meeting"]);

export interface ChatInfo {
  id: string;
  topic?: string;
  chatType: ChatMessageRecord["chatType"];
  webUrl?: string;
  members?: Person[];
}

export function normaliseChatMessage(m: ChatMessage, chat: ChatInfo, user: Pick<User, "id" | "mail">, snippets: boolean, snippetChars: number): ChatMessageRecord | undefined {
  if (!m.id || !m.createdDateTime || !isCountable(m)) return undefined;
  const from = personFromIdentitySet(user, m.from);
  const record: ChatMessageRecord = {
    kind: "chat",
    id: m.id,
    chatId: chat.id,
    chatType: chat.chatType,
    sentAt: new Date(m.createdDateTime).toISOString(),
    from,
    isFromMe: !!from.isMe,
    messageType: "message",
  };
  if (chat.topic) record.topic = chat.topic;
  if (chat.members?.length) record.members = chat.members;
  if (snippets) {
    const text = messageText(m, snippetChars);
    if (text) record.text = text;
  }
  if (m.webUrl) record.webLink = m.webUrl;
  else if (chat.webUrl) record.webLink = chat.webUrl;
  return record;
}

export function normaliseChannelMessage(
  m: ChatMessage,
  channel: { teamId: string; channelId: string; teamName: string; channelName: string },
  user: Pick<User, "id" | "mail">,
  snippets: boolean,
  snippetChars: number,
): ChannelMessageRecord | undefined {
  if (!m.id || !m.createdDateTime || !isCountable(m)) return undefined;
  const from = personFromIdentitySet(user, m.from);
  const record: ChannelMessageRecord = {
    kind: "channel",
    id: m.id,
    teamId: channel.teamId,
    teamName: channel.teamName,
    channelId: channel.channelId,
    channelName: channel.channelName,
    sentAt: new Date(m.createdDateTime).toISOString(),
    from,
    isFromMe: !!from.isMe,
  };
  if (m.subject) record.subject = m.subject;
  if (snippets) {
    const text = messageText(m, snippetChars);
    if (text) record.text = text;
  }
  if (m.replyToId) record.replyToId = m.replyToId;
  if (m.webUrl) record.webLink = m.webUrl;
  return record;
}

interface ChatCursor {
  /** chatId -> next URL to read, or null when that chat is finished. */
  next: Record<string, string | null>;
  info: Record<string, Omit<ChatInfo, "members">>;
}

/**
 * Teams chats, delegated and metadata-first:
 *  1. GET /me/chats?$expand=lastMessagePreview&$orderby=lastMessagePreview/createdDateTime desc ($top <= 50)
 *     and stop once the last message predates the period (bounded by maxChats).
 *  2. Members via $batch GET /chats/{id}/members (the $expand=members form caps at 25 members).
 *  3. Messages via $batch GET /chats/{id}/messages?$orderby=createdDateTime desc&$filter=createdDateTime lt {end}
 *     ($top <= 50; createdDateTime supports only `lt`), paging backwards until older than the period start.
 * Metered/protected export APIs (getAllMessages) are never used.
 */
export async function fetchChats(ctx: SourceContext): Promise<SourceOutcome> {
  let state = parseCursor<ChatCursor>(ctx.checkpoint.cursor);
  let truncated = false;
  let partial = false;
  if (!state) {
    state = { next: {}, info: {} };
    const startIso = ctx.start.toISOString();
    const list = `/me/chats${query({ $expand: "lastMessagePreview", $orderby: "lastMessagePreview/createdDateTime desc", $top: 50 })}`;
    outer: for await (const page of ctx.client.pages<Chat>(list, ctx.scopes)) {
      for (const chat of page.items) {
        const last = chat.lastMessagePreview?.createdDateTime;
        if (!chat.id || !last) continue; // no messages at all
        if (last < startIso) break outer; // ordered newest-first: everything after is older
        if (Object.keys(state.next).length >= ctx.limits.maxChats) {
          truncated = true;
          ctx.note(`Only the ${ctx.limits.maxChats} most recently active chats were read (limit maxChats).`);
          break outer;
        }
        state.info[chat.id] = {
          id: chat.id,
          chatType: CHAT_TYPES.has(chat.chatType ?? "") ? (chat.chatType as ChatInfo["chatType"]) : "unknown",
          ...(chat.topic ? { topic: chat.topic } : {}),
          ...(chat.webUrl ? { webUrl: chat.webUrl } : {}),
        };
        state.next[chat.id] = `/chats/${encodeURIComponent(chat.id)}/messages${query({
          $top: 50,
          $orderby: "createdDateTime desc",
          $filter: `createdDateTime lt ${odataDate(ctx.end)}`,
        })}`;
      }
    }
    ctx.checkpoint.cursor = JSON.stringify(state);
    ctx.emit([], `${Object.keys(state.next).length} chats active in the period`);
  }

  const pendingIds = Object.keys(state.next).filter((id) => state.next[id]);
  const members = await fetchMembers(ctx, pendingIds);
  let count = 0;
  const counts = new Map<string, number>();
  const startMs = ctx.start.getTime();

  for (let round = 0; ; round++) {
    const active = Object.entries(state.next).filter((e): e is [string, string] => !!e[1]);
    if (!active.length) break;
    if (ctx.timeUp()) {
      truncated = true;
      ctx.note(ceilingNote(ctx.limits));
      break;
    }
    const responses = await ctx.client.batch<{ value?: ChatMessage[]; "@odata.nextLink"?: string }>(
      active.map(([id, url]) => ({ id, url })),
      ctx.scopes,
    );
    const firstDenied = responses.find((r) => r.status === 403);
    if (round === 0 && firstDenied && responses.every((r) => r.status === 403)) throw batchItemError(firstDenied, "/chats/{id}/messages");
    const records: ChatMessageRecord[] = [];
    for (const r of responses) {
      const chatId = r.id;
      if (r.status !== 200) {
        // A chat you've lost access to (left a meeting chat, external chat removed) isn't missing
        // data: it's no longer yours to read. Only other failures make the source partial.
        const noAccess = r.status === 403 || r.status === 404;
        if (!noAccess) partial = true;
        ctx.note(noAccess ? `Chat ${shortId(chatId)}: you no longer have access to its messages (HTTP ${r.status}).` : `Chat ${shortId(chatId)}: messages unavailable (HTTP ${r.status}).`);
        state.next[chatId] = null;
        continue;
      }
      const info = { ...(state.info[chatId] ?? { id: chatId, chatType: "unknown" as const }), members: members.get(chatId) };
      let reachedStart = false;
      for (const m of r.body?.value ?? []) {
        if (m.createdDateTime && Date.parse(m.createdDateTime) < startMs) {
          reachedStart = true;
          continue;
        }
        if (!inPeriod(m.createdDateTime ?? undefined, ctx)) continue;
        const rec = normaliseChatMessage(m, info, ctx.user, ctx.snippets, ctx.limits.snippetChars);
        if (!rec) continue;
        records.push(rec);
        counts.set(chatId, (counts.get(chatId) ?? 0) + 1);
      }
      const next = r.body?.["@odata.nextLink"];
      if ((counts.get(chatId) ?? 0) >= ctx.limits.maxMessagesPerChat && next && !reachedStart) {
        truncated = true;
        ctx.note(`Chat ${shortId(chatId)}: stopped at ${ctx.limits.maxMessagesPerChat} messages (limit maxMessagesPerChat).`);
        state.next[chatId] = null;
      } else state.next[chatId] = reachedStart || !next ? null : next;
    }
    ctx.checkpoint.cursor = JSON.stringify(state);
    ctx.emit(records);
    count += records.length;
  }
  return { count, truncated, partial, exhaustive: !truncated };
}

async function fetchMembers(ctx: SourceContext, chatIds: string[]): Promise<Map<string, Person[]>> {
  const out = new Map<string, Person[]>();
  if (!chatIds.length) return out;
  const res = await ctx.client.batch<{ value?: AadUserConversationMember[] }>(
    chatIds.map((id) => ({ id, url: `/chats/${encodeURIComponent(id)}/members` })),
    ctx.scopes,
  );
  for (const r of res) {
    if (r.status !== 200) continue;
    out.set(
      r.id,
      (r.body?.value ?? []).map((m) => makePerson(ctx.user, { id: m.userId, name: m.displayName, email: m.email })),
    );
  }
  return out;
}

function shortId(id: string): string {
  return id.length > 18 ? `${id.slice(0, 15)}…` : id;
}

/**
 * Teams channel messages, ONLY for channels the user explicitly selected.
 * GET /teams/{team}/channels/{channel}/messages?$top=50&$expand=replies. The API supports no
 * $filter/$orderby, so pages are read up to maxMessagesPerChannel and filtered client-side.
 * Needs ChannelMessage.Read.All (admin consent): a 403 surfaces as coverage "denied".
 */
export async function fetchChannelMessages(ctx: SourceContext): Promise<SourceOutcome> {
  const state = parseCursor<{ next: Record<string, string | null> }>(ctx.checkpoint.cursor) ?? { next: {} };
  let count = 0;
  let truncated = false;
  let partial = false;
  let denied = 0;
  for (const ch of ctx.channels) {
    const key = `${ch.teamId}|${ch.channelId}`;
    if (state.next[key] === null) continue;
    const meta = { teamId: ch.teamId, channelId: ch.channelId, teamName: ch.teamName ?? "Team", channelName: ch.channelName ?? "Channel" };
    const start = state.next[key] ?? `/teams/${encodeURIComponent(ch.teamId)}/channels/${encodeURIComponent(ch.channelId)}/messages${query({ $top: 50, $expand: "replies" })}`;
    let read = 0;
    try {
      for await (const page of ctx.client.pages<ChatMessage>(start, ctx.scopes)) {
        const records: ChannelMessageRecord[] = [];
        for (const m of page.items) {
          read += 1 + (m.replies?.length ?? 0);
          for (const msg of [m, ...(m.replies ?? [])]) {
            if (!inPeriod(msg.createdDateTime ?? undefined, ctx)) continue;
            const rec = normaliseChannelMessage(msg, meta, ctx.user, ctx.snippets, ctx.limits.snippetChars);
            if (rec) records.push(rec);
          }
          if ((m.replies?.length ?? 0) >= 200) ctx.note(`${meta.channelName}: a thread has more than 200 replies; extra replies were not read.`);
        }
        state.next[key] = page.nextLink ?? null;
        ctx.checkpoint.cursor = JSON.stringify(state);
        ctx.emit(records);
        count += records.length;
        if (page.nextLink && (read >= ctx.limits.maxMessagesPerChannel || ctx.timeUp())) {
          truncated = true;
          state.next[key] = null;
          ctx.note(read >= ctx.limits.maxMessagesPerChannel ? `${meta.channelName}: stopped after ${read} messages (limit maxMessagesPerChannel).` : ceilingNote(ctx.limits));
          break;
        }
      }
      state.next[key] = null;
    } catch (e) {
      if (!(e instanceof GraphError)) throw e;
      if (e.isPermissionError) denied++;
      partial = true;
      state.next[key] = null;
      ctx.note(`${meta.teamName} / ${meta.channelName}: HTTP ${e.status} ${e.code}.`);
    }
  }
  if (denied > 0 && denied === ctx.channels.length) throw new GraphError(403, "Forbidden", "ChannelMessage.Read.All was not granted (admin consent required).", "/teams/{id}/channels/{id}/messages");
  return { count, truncated, partial, exhaustive: !truncated };
}
