import type { Person, PersonKind, User } from "@workwrapped/schema";

/**
 * Person.kind heuristics. Deliberately conservative: anything not clearly automated or a list
 * stays "person". Evidence used is limited to the address/display name and, for Teams, the
 * `from.application` identity (bots and connectors post as applications, not users).
 */
const BOT_LOCAL = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|notifications?|notify|mailer[-_.]?daemon|postmaster|bounces?|auto[-_.]?(reply|mail|notify)|alerts?|digest|newsletter|news|updates?|bot|robot)([-_.+].*)?$/i;
const BOT_NAME = /\b(no[- ]?reply|do not reply|mailer[- ]daemon|postmaster|notifications?|bot)\b/i;
const BOT_DOMAIN = /(^|\.)(microsoft\.com|microsoftonline\.com|sharepointonline\.com|yammer\.com|teams\.mail\.microsoft|email\.teams\.microsoft\.com|planner\.office365\.com)$/i;
const BOT_DOMAIN_LOCAL = /^(no[-_.]?reply|notifications?|msonlineservicesteam|maccount|microsoft365|o365mc|planner|sharepoint|teams|yammer|viva|msgraph|azure-noreply)$/i;
const SERVICE_LOCAL = /^(svc|service|srv|sa|system|sysadmin|admin|administrator|it[-_.]?support|helpdesk|servicedesk|support|jira|confluence|github|gitlab|azuredevops|devops|ci|build|scanner|printer|calendar|booking|bookings|rooms?|meetingroom|facilities|hr[-_.]?system)([-_.].*)?$/i;
const GROUP_LOCAL = /^(all|allstaff|all[-_.]staff|everyone|staff|team|teams|dl|list|group|grp|distro|announce|announcements|company|org|office)([-_.].*)?$|([-_.](dl|list|all|team|group|grp|distro))$|^dl[-_.]/i;
const GROUP_NAME = /\b(all staff|everyone|distribution list|mailing list|dl)\b|^(all|team|group)\b/i;

export interface PersonInput {
  name?: string | null;
  email?: string | null;
  id?: string | null;
  /** Teams: message posted by an application identity (bot / connector / workflow). */
  isApplication?: boolean;
}

export function classifyPerson(input: PersonInput): PersonKind {
  if (input.isApplication) return "bot";
  const email = (input.email ?? "").trim().toLowerCase();
  const name = (input.name ?? "").trim();
  const [local = "", domain = ""] = email.split("@");
  if (email && BOT_LOCAL.test(local)) return "bot";
  if (email && BOT_DOMAIN.test(domain) && BOT_DOMAIN_LOCAL.test(local)) return "bot";
  if (name && BOT_NAME.test(name)) return "bot";
  if (email && SERVICE_LOCAL.test(local)) return "service";
  if (email && GROUP_LOCAL.test(local)) return "group";
  if (name && GROUP_NAME.test(name) && !email.includes(".")) return "group";
  if (!email && !name) return "unknown";
  return "person";
}

export function isMe(user: Pick<User, "id" | "mail">, p: { id?: string | null; email?: string | null }): boolean {
  if (p.id && p.id === user.id) return true;
  return !!(p.email && user.mail && p.email.toLowerCase() === user.mail.toLowerCase());
}

export function makePerson(user: Pick<User, "id" | "mail">, input: PersonInput): Person {
  const email = input.email?.trim() || undefined;
  const name = input.name?.trim() || email || "Unknown";
  const me = isMe(user, { id: input.id, email });
  const person: Person = { name, kind: me ? "person" : classifyPerson(input) };
  if (input.id) person.id = input.id;
  if (email) person.email = email;
  if (me) person.isMe = true;
  return person;
}

/** Outlook recipient { emailAddress: { name, address } } -> Person. */
export function personFromRecipient(user: Pick<User, "id" | "mail">, r: { emailAddress?: { name?: string | null; address?: string | null } | null } | null | undefined): Person {
  return makePerson(user, { name: r?.emailAddress?.name, email: r?.emailAddress?.address });
}

/** Teams chatMessageFromIdentitySet -> Person. */
export function personFromIdentitySet(
  user: Pick<User, "id" | "mail">,
  from: { user?: { id?: string | null; displayName?: string | null } | null; application?: { id?: string | null; displayName?: string | null } | null } | null | undefined,
): Person {
  if (from?.application) return makePerson(user, { id: from.application.id, name: from.application.displayName ?? "App", isApplication: true });
  return makePerson(user, { id: from?.user?.id, name: from?.user?.displayName });
}
