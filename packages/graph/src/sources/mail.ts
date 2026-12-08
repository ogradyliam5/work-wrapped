import type { Message } from "@microsoft/microsoft-graph-types";
import type { MailRecord, User } from "@workwrapped/schema";
import { batchItemError } from "../client";
import { personFromRecipient } from "../people";
import { truncate } from "../util";
import { ceilingNote, odataDate, query, type SourceContext, type SourceOutcome } from "./context";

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

/** GET /me/mailFolders/sentitems/messages filtered on sentDateTime within the period. */
export async function fetchSentMail(ctx: SourceContext): Promise<SourceOutcome> {
  const start =
    ctx.checkpoint.cursor ??
    `/me/mailFolders/sentitems/messages${query({
      $filter: `sentDateTime ge ${odataDate(ctx.start)} and sentDateTime lt ${odataDate(ctx.end)}`,
      $select: select(ctx.snippets),
      $top: ctx.limits.mailPageSize,
    })}`;
  return pageMessages(ctx, start, "sent", () => true);
}

/**
 * Received mail: GET /me/messages (all folders, including Deleted Items and Clutter per Learn)
 * filtered on receivedDateTime, then client-side exclusion of Sent Items, Drafts, Outbox and Junk
 * (by parentFolderId) and of anything sent by the user. Chosen over inbox-only because rules,
 * archiving and Focused/Other moves would otherwise silently drop received mail.
 */
export async function fetchReceivedMail(ctx: SourceContext): Promise<SourceOutcome> {
  const excluded = await resolveExcludedFolderIds(ctx);
  const start =
    ctx.checkpoint.cursor ??
    `/me/messages${query({
      $filter: `receivedDateTime ge ${odataDate(ctx.start)} and receivedDateTime lt ${odataDate(ctx.end)} and isDraft eq false`,
      $select: select(ctx.snippets),
      $top: ctx.limits.mailPageSize,
    })}`;
  return pageMessages(ctx, start, "received", (m) => !(m.parentFolderId && excluded.has(m.parentFolderId)));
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

async function pageMessages(ctx: SourceContext, start: string, direction: "sent" | "received", keep: (m: Message) => boolean): Promise<SourceOutcome> {
  let count = 0;
  let truncated = false;
  for await (const page of ctx.client.pages<Message>(start, ctx.scopes)) {
    const records: MailRecord[] = [];
    for (const raw of page.items) {
      if (!keep(raw)) continue;
      const rec = normaliseMessage(raw, direction, ctx.user, ctx.snippets);
      if (!rec) continue;
      if (direction === "received" && rec.from.isMe) continue;
      records.push(rec);
    }
    ctx.checkpoint.cursor = page.nextLink;
    ctx.emit(records);
    count += records.length;
    if (page.nextLink && count >= ctx.limits.maxMailMessages) {
      truncated = true;
      ctx.note(`Stopped after ${count} messages (limit maxMailMessages).`);
      break;
    }
    if (page.nextLink && ctx.timeUp()) {
      truncated = true;
      ctx.note(ceilingNote(ctx.limits));
      break;
    }
  }
  return { count, truncated, partial: false, exhaustive: !truncated };
}
