import { classifyParticipant, isNonPersonKind, meAliasMatcher, normaliseAddress, participantLabel, stableId, type Person, type PersonKind, type User } from "@workwrapped/schema";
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
  /** Bots, services, groups, distribution lists, brands/organisations, test accounts and automated senders. */
  nonPerson: boolean;
  /** Distribution list / group (subset of nonPerson). */
  isGroup: boolean;
  isExternal: boolean;
  excluded: boolean;
}

/** Heuristic: is this address alone a bot/service or a group rather than a person? (Shared rules: `classifyParticipant`.) */
export function classifyAddress(email: string | undefined): { bot: boolean; group: boolean } {
  if (!email) return { bot: false, group: false };
  const { kind } = classifyParticipant({ email });
  return { bot: kind === "bot" || kind === "service" || kind === "organisation", group: kind === "group" };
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
  /** Your id, mail and aliases, your full display name, and unnamed addresses carrying your first name and surname. */
  private readonly matchesMe: (p: { id?: string | null; email?: string | null; name?: string | null }) => boolean;
  /** Lower-case name tokens of everyone seen (used to keep names out of project/theme keywords). */
  readonly nameTokens = new Set<string>();

  constructor(
    private readonly user: User,
    excludedPeople: readonly string[] = [],
  ) {
    this.matchesMe = meAliasMatcher(user);
    this.excludedMatchers = excludedPeople.map((x) => x.trim().toLowerCase()).filter(Boolean);
    for (const t of rawTokens(user.displayName)) this.nameTokens.add(t);
  }

  isMe(p: Person | undefined): boolean {
    if (!p) return false;
    if (p.isMe) return true;
    return this.matchesMe(p);
  }

  resolve(p: Person): PersonRef {
    // Guest UPNs (x_domain.tld#EXT#@tenant) resolve to, and are shown as, the address they stand for.
    const email = normaliseAddress(p.email) || undefined;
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
    // Re-check every participant with the shared rules, so datasets stored before a rule existed benefit too.
    // A stored non-person kind (Teams application, room, explicit fixture) is kept.
    const stored: PersonKind = p.kind ?? "person";
    const verdict = classifyParticipant({ name: p.name, email: p.email });
    const kind: PersonKind = isNonPersonKind(stored) || verdict.kind === "person" ? stored : verdict.kind;
    const isGroup = kind === "group";
    const nonPerson = isNonPersonKind(kind);
    const name = participantLabel({ name: p.name, email: p.email }) ?? p.name;
    const lowerName = p.name.toLowerCase();
    const rawEmail = p.email?.trim().toLowerCase();
    const excluded = this.excludedMatchers.some((m) => m === email || m === rawEmail || m === p.id?.toLowerCase() || m === lowerName || m === name.toLowerCase());
    const ref: PersonRef = {
      key,
      id: p.id ?? stableId("person", email ?? nameKey),
      name,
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
    if (!ref.nonPerson) for (const t of rawTokens(name)) this.nameTokens.add(t);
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
