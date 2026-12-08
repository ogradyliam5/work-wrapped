import type { Message } from "@microsoft/microsoft-graph-types";
import { localParts, zonedStartOfDay, type MailRecord, type User } from "@workwrapped/schema";
import { batchItemError } from "../client";
import { personFromRecipient } from "../people";
import { truncate } from "../util";
import { ceilingNote, odataDate, parseCursor, query, type SourceContext, type SourceOutcome } from "./context";

/**
 * Mail.ReadBasic covers every property selected here; bodyPreview is added (and Mail.Read
 * requested) only when the user opted in to "metadata-and-snippets".
 */
const MAIL_SELECT = [
  "id",
  "conversationId",
  "subject",
  "sentDateTime",
  "receivedDateTime",
  "from",
  "toRecipients",
  "ccRecipients",
  "importance",
  "hasAttachments",
  "isDraft",
  "webLink",
  "categories",
  "parentFolderId",
];

const AUTO_SUBJECT = /^(automatic reply|auto(matic)?[- ]?reply|out of office|undeliverable|delivery status notification|accepted:|declined:|tentative:)/i;

export function normaliseMessage(raw: Message, direction: "sent" | "received", user: Pick<User, "id" | "mail">, snippets: boolean): MailRecord | undefined {
  const at = direction === "sent" ? (raw.sentDateTime ?? raw.receivedDateTime) : (raw.receivedDateTime ?? raw.sentDateTime);
  if (!raw.id || !at) return undefined;
  const from = personFromRecipient(user, raw.from ?? raw.sender);
  const subject = raw.subject?.trim() || "(no subject)";
  const record: MailRecord = {
    kind: "mail",
    id: raw.id,
    subject,
    sentAt: new Date(at).toISOString(),
    direction,
    from,
    to: (raw.toRecipients ?? []).map((r) => personFromRecipient(user, r)),
    cc: (raw.ccRecipients ?? []).map((r) => personFromRecipient(user, r)),
    hasAttachments: !!raw.hasAttachments,
  };
  if (raw.conversationId) record.conversationId = raw.conversationId;
  if (snippets && raw.bodyPreview) record.bodyPreview = truncate(raw.bodyPreview, 255);
  if (raw.importance === "low" || raw.importance === "normal" || raw.importance === "high") record.importance = raw.importance;
  if (typeof raw.isDraft === "boolean") record.isDraft = raw.isDraft;
  if (from.kind === "bot" || from.kind === "service" || AUTO_SUBJECT.test(subject)) record.isAutomated = true;
  if (raw.webLink) record.webLink = raw.webLink;
  if (raw.categories?.length) record.categories = raw.categories;
  return record;
}

function select(snippets: boolean): string {
  return (snippets ? [...MAIL_SELECT, "bodyPreview"] : MAIL_SELECT).join(",");
}

/** One month of the period: mail is read slice by slice, several at once, within the mailbox lane. */
export interface MailSlice {
  start: Date;
  end: Date;
  /** Stable key for the checkpoint: the slice start as an ISO instant. */
  key: string;
}

/**
 * Split [start, end) into calendar months in the person's time zone, clamped to the period. A period
 * inside one month is a single slice with exactly the period's bounds.
 */
export function mailSlices(start: Date, end: Date, timeZone: string): MailSlice[] {
  const out: MailSlice[] = [];
  let s = start;
  while (s < end) {
    const p = localParts(s, timeZone);
    const year = p.month === 12 ? p.year + 1 : p.year;
    const month = p.month === 12 ? 1 : p.month + 1;
    const next = zonedStartOfDay(`${year}-${String(month).padStart(2, "0")}-01`, timeZone);
    const e = next < end ? next : end;
    out.push({ start: s, end: e, key: s.toISOString() });
    s = e;
  }
  return out;
}

/** Checkpoint state for sliced mail: each slice's next page, or "done". */
interface MailCursor {
  v: 1;
  slices: Record<string, string>;
}

/** Slices read at once (the client's mailbox lane bounds the requests across all sources). */
const SLICE_CONCURRENCY = 4;

/** GET /me/mailFolders/sentitems/messages filtered on sentDateTime, one slice per month. */
export async function fetchSentMail(ctx: SourceContext): Promise<SourceOutcome> {
  const collection = "/me/mailFolders/sentitems/messages";
  const filter = (sl: MailSlice) => `sentDateTime ge ${odataDate(sl.start)} and sentDateTime lt ${odataDate(sl.end)}`;
  return readSlices(ctx, collection, filter, "sent", () => true);
}

/**
 * Received mail: GET /me/messages (all folders, including Deleted Items and Clutter per Learn)
 * filtered on receivedDateTime, then client-side exclusion of Sent Items, Drafts, Outbox and Junk
 * (by parentFolderId) and of anything sent by the user. Chosen over inbox-only because rules,
 * archiving and Focused/Other moves would otherwise silently drop received mail.
 */
export async function fetchReceivedMail(ctx: SourceContext): Promise<SourceOutcome> {
  const excluded = await resolveExcludedFolderIds(ctx);
  const filter = (sl: MailSlice) => `receivedDateTime ge ${odataDate(sl.start)} and receivedDateTime lt ${odataDate(sl.end)} and isDraft eq false`;
  return readSlices(ctx, "/me/messages", filter, "received", (m) => !(m.parentFolderId && excluded.has(m.parentFolderId)));
}

const EXCLUDED_FOLDERS = ["sentitems", "drafts", "outbox", "junkemail"] as const;

async function resolveExcludedFolderIds(ctx: SourceContext): Promise<Set<string>> {
  const res = await ctx.client.batch<{ id?: string }>(
    EXCLUDED_FOLDERS.map((name) => ({ id: name, url: `/me/mailFolders/${name}?$select=id` })),
    ctx.scopes,
  );
  const ids = new Set<string>();
  for (const r of res) {
    if (r.status === 200 && r.body?.id) ids.add(r.body.id);
    else if (r.status === 403) throw batchItemError(r, `/me/mailFolders/${r.id}`);
  }
  if (ids.size < EXCLUDED_FOLDERS.length) ctx.note("Some well-known folders (sent/drafts/outbox/junk) could not be resolved; received mail may include a few non-inbound items.");
  return ids;
}

/**
 * Read every month of the period, up to SLICE_CONCURRENCY at once. Each slice pages through its own
 * filter; its records are kept only when they fall inside the slice (Graph's filter already does
 * this; it also keeps any overlap from being counted twice). The checkpoint records each slice's
 * next page, so a cancelled run resumes without re-reading finished months.
 */
async function readSlices(
  ctx: SourceContext,
  collection: string,
  filter: (sl: MailSlice) => string,
  direction: "sent" | "received",
  keep: (m: Message) => boolean,
): Promise<SourceOutcome> {
  const url = (sl: MailSlice) => `${collection}${query({ $filter: filter(sl), $select: select(ctx.snippets), $top: ctx.limits.mailPageSize })}`;
  const prior = parseCursor<MailCursor>(ctx.checkpoint.cursor);
  const state: MailCursor = prior?.v === 1 && prior.slices ? prior : { v: 1, slices: {} };
  const slices = mailSlices(ctx.start, ctx.end, ctx.period.timeZone).filter((sl) => state.slices[sl.key] !== "done");
  // On a fresh run, ask Outlook how much there is, so progress can say "of about N". Optional: if any
  // month can't be counted, progress just counts up.
  if (!prior && slices.length) {
    const counts = await Promise.all(slices.map((sl) => ctx.client.count(collection, filter(sl), ctx.scopes)));
    if (counts.every((n): n is number => n !== undefined)) ctx.expect(counts.reduce((a, b) => a + b, 0));
  }
  let count = 0;
  let truncated = false;
  let stop = false;

  const readSlice = async (sl: MailSlice): Promise<void> => {
    const from = sl.start.getTime();
    const to = sl.end.getTime();
    for await (const page of ctx.client.pages<Message>(state.slices[sl.key] ?? url(sl), ctx.scopes)) {
      const records: MailRecord[] = [];
      for (const raw of page.items) {
        if (!keep(raw)) continue;
        const rec = normaliseMessage(raw, direction, ctx.user, ctx.snippets);
        if (!rec) continue;
        const t = Date.parse(rec.sentAt);
        if (t < from || t >= to) continue;
        if (direction === "received" && rec.from.isMe) continue;
        records.push(rec);
      }
      state.slices[sl.key] = page.nextLink ?? "done";
      ctx.checkpoint.cursor = JSON.stringify(state);
      ctx.emit(records);
      count += records.length;
      if (stop) return;
      if (page.nextLink && count >= ctx.limits.maxMailMessages) {
        truncated = stop = true;
        ctx.note(`Stopped after ${count} messages (limit maxMailMessages).`);
        return;
      }
      if (page.nextLink && ctx.timeUp()) {
        truncated = stop = true;
        ctx.note(ceilingNote(ctx.limits));
        return;
      }
    }
    state.slices[sl.key] = "done";
    ctx.checkpoint.cursor = JSON.stringify(state);
  };

  // A small pool: each worker takes the next unread month until none are left or the run must stop.
  // The first failure stops every worker (each finishes the page in hand), and only once all have
  // stopped is the failure reported, so nothing is read after the source has given up.
  let nextIndex = 0;
  let failure: { error: unknown } | undefined;
  const worker = async (): Promise<void> => {
    while (!stop && nextIndex < slices.length) {
      try {
        await readSlice(slices[nextIndex++]!);
      } catch (error) {
        failure ??= { error };
        stop = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(SLICE_CONCURRENCY, slices.length) }, worker));
  if (failure) throw failure.error;
  return { count, truncated, partial: false, exhaustive: !truncated };
}
