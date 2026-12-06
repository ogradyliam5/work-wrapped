import { stableId, type Person, type PersonKind, type User } from "@workwrapped/schema";
import { foldDiacritics, rawTokens } from "./text";

/** A resolved participant. `key` is the stable identity used across sources. */
export interface PersonRef {
  key: string;
  /** Collaborator id exposed in the report (Entra id when known, otherwise a stable hash). */
  id: string;
  name: string;
  email?: string;
  kind: PersonKind;
  isMe: boolean;
  /** Bots, services, groups, distribution lists and automated senders. */
  nonPerson: boolean;
  /** Distribution list / group (subset of nonPerson). */
  isGroup: boolean;
  isExternal: boolean;
  excluded: boolean;
}

const BOT_LOCAL =
  /(?:^|[._+-])(?:no-?reply|do-?not-?reply|donotreply|notifications?|notify|alerts?|newsletters?|news|mailer-daemon|postmaster|bounces?|automated|automailer|daemon|digest|system|robot|bot|helpdesk-noreply)(?:$|[._+-])/i;
const GROUP_LOCAL = /^(?:all[-_.]|everyone|staff[-_.]|dl[-_.])|[-_.](?:guild|dl|list|all|everyone|group)$/i;
const BOT_DOMAIN = /^(?:notifications?|noreply|no-reply|mailer|bounce|alerts?)\./i;

/** Heuristic: is this address a bot/service/group rather than a person? */
export function classifyAddress(email: string | undefined): { bot: boolean; group: boolean } {
  if (!email) return { bot: false, group: false };
  const [local = "", domain = ""] = email.toLowerCase().split("@");
  return { bot: BOT_LOCAL.test(local) || BOT_DOMAIN.test(domain), group: GROUP_LOCAL.test(local) };
}

export function domainOf(email: string | undefined): string | undefined {
  const at = email?.lastIndexOf("@") ?? -1;
  return at >= 0 ? email!.slice(at + 1).toLowerCase() : undefined;
}

export function isExternalEmail(email: string | undefined, homeDomains: readonly string[]): boolean {
  const d = domainOf(email);
  if (!d || homeDomains.length === 0) return false;
  return !homeDomains.some((h) => {
    const hd = h.toLowerCase();
    return d === hd || d.endsWith(`.${hd}`);
  });
}

/** Resolves raw `Person` objects into stable identities, merging id/email aliases. */
export class PeopleIndex {
  private readonly byKey = new Map<string, PersonRef>();
  private readonly alias = new Map<string, string>();
  private readonly excludedMatchers: string[];
  private readonly meEmail?: string;
  /** Lower-case name tokens of everyone seen (used to keep names out of project/theme keywords). */
  readonly nameTokens = new Set<string>();

  constructor(
    private readonly user: User,
    excludedPeople: readonly string[] = [],
  ) {
    this.meEmail = user.mail?.toLowerCase();
    this.excludedMatchers = excludedPeople.map((x) => x.trim().toLowerCase()).filter(Boolean);
    for (const t of rawTokens(user.displayName)) this.nameTokens.add(t);
  }

  isMe(p: Person | undefined): boolean {
    if (!p) return false;
    if (p.isMe) return true;
    if (p.id && p.id === this.user.id) return true;
    const e = p.email?.toLowerCase();
    return !!e && !!this.meEmail && e === this.meEmail;
  }

  resolve(p: Person): PersonRef {
    const email = p.email?.trim().toLowerCase() || undefined;
    const idKey = p.id ? `id:${p.id}` : undefined;
    const emailKey = email ? `em:${email}` : undefined;
    const nameKey = `nm:${foldDiacritics(p.name).toLowerCase().trim()}`;
    const existing = (idKey && this.alias.get(idKey)) || (emailKey && this.alias.get(emailKey)) || (!idKey && !emailKey ? this.alias.get(nameKey) : undefined);
    if (existing) {
      const ref = this.byKey.get(existing)!;
      if (idKey && !this.alias.has(idKey)) this.alias.set(idKey, existing);
      if (emailKey && !this.alias.has(emailKey)) this.alias.set(emailKey, existing);
      if (!ref.email && email) ref.email = email;
      return ref;
    }
    const key = emailKey ?? idKey ?? nameKey;
    const me = this.isMe(p);
    const addr = classifyAddress(email);
    const kind: PersonKind = p.kind ?? "person";
    const isGroup = kind === "group" || addr.group;
    const nonPerson = kind === "bot" || kind === "service" || isGroup || addr.bot;
    const lowerName = p.name.toLowerCase();
    const excluded = this.excludedMatchers.some((m) => m === email || m === p.id?.toLowerCase() || m === lowerName);
    const ref: PersonRef = {
      key,
      id: p.id ?? stableId("person", email ?? nameKey),
      name: p.name,
      email,
      kind,
      isMe: me,
      nonPerson: !me && nonPerson,
      isGroup: !me && isGroup,
      isExternal: !me && isExternalEmail(email, this.user.homeDomains ?? []),
      excluded,
    };
    this.byKey.set(key, ref);
    if (idKey) this.alias.set(idKey, key);
    if (emailKey) this.alias.set(emailKey, key);
    if (!idKey && !emailKey) this.alias.set(nameKey, key);
    if (!ref.nonPerson) for (const t of rawTokens(p.name)) this.nameTokens.add(t);
    return ref;
  }

  get(key: string): PersonRef | undefined {
    return this.byKey.get(key);
  }

  /** True when the person can be a collaborator (a real person, not me, not excluded). */
  isCollaboratorCandidate(ref: PersonRef): boolean {
    return !ref.isMe && !ref.nonPerson && !ref.excluded;
  }
}
