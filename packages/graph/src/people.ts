import { classifyParticipant, meAliasMatcher, normaliseAddress, participantLabel, type MeIdentity, type Person, type PersonKind } from "@workwrapped/schema";

/**
 * Person.kind at acquisition time. The rules live in @workwrapped/schema (`classifyParticipant`) so analytics
 * applies exactly the same ones to stored datasets. Deliberately conservative: anything not clearly
 * automated, a product, a brand, a list, a meeting bot or a test account stays "person". For Teams, the
 * `from.application` identity marks bots and connectors (they post as applications, not users).
 */
export interface PersonInput {
  name?: string | null;
  email?: string | null;
  id?: string | null;
  /** Teams: message posted by an application identity (bot / connector / workflow). */
  isApplication?: boolean;
}

/** The signed-in user as far as "is this me?" needs: id and mail, plus display name and aliases when known. */
export type UserIdentity = MeIdentity & { id: string };

export function classifyPerson(input: PersonInput): PersonKind {
  if (!input.isApplication && !input.email?.trim() && !input.name?.trim()) return "unknown";
  return classifyParticipant(input).kind;
}

const matchers = new WeakMap<object, ReturnType<typeof meAliasMatcher>>();
function matcherFor(user: UserIdentity): ReturnType<typeof meAliasMatcher> {
  let m = matchers.get(user);
  if (!m) {
    m = meAliasMatcher(user);
    matchers.set(user, m);
  }
  return m;
}

/** True for the signed-in user's own identities: id, mail, aliases (guest UPNs decoded), full display name, or an unnamed address carrying their first name and surname. */
export function isMe(user: UserIdentity, p: { id?: string | null; email?: string | null; name?: string | null }): boolean {
  return matcherFor(user)(p);
}

/**
 * People already made for a user, by their inputs. A heavy mailbox names the same few hundred people
 * on hundreds of thousands of messages: sharing one frozen object per person saves most of the memory
 * those references would take, and the classification work with it.
 */
const people = new WeakMap<object, Map<string, Person>>();

export function makePerson(user: UserIdentity, input: PersonInput): Person {
  let known = people.get(user);
  if (!known) {
    known = new Map();
    people.set(user, known);
  }
  const key = `${input.isApplication ? "app" : "user"}|${input.id ?? ""}|${(input.email ?? "").trim().toLowerCase()}|${input.name ?? ""}`;
  const cached = known.get(key);
  if (cached) return cached;
  // Guest UPNs (x_domain.tld#EXT#@tenant) are stored and shown as the address they stand for.
  const email = normaliseAddress(input.email) ? participantLabel({ email: input.email }) : undefined;
  const name = participantLabel({ name: input.name, email }) || "Unknown";
  const me = !input.isApplication && isMe(user, { id: input.id, email: input.email, name: input.name });
  const person: Person = { name, kind: me ? "person" : classifyPerson(input) };
  if (input.id) person.id = input.id;
  if (email) person.email = email;
  if (me) person.isMe = true;
  Object.freeze(person);
  known.set(key, person);
  return person;
}

/** Outlook recipient { emailAddress: { name, address } } -> Person. */
export function personFromRecipient(user: UserIdentity, r: { emailAddress?: { name?: string | null; address?: string | null } | null } | null | undefined): Person {
  return makePerson(user, { name: r?.emailAddress?.name, email: r?.emailAddress?.address });
}

/** Teams chatMessageFromIdentitySet -> Person. */
export function personFromIdentitySet(
  user: UserIdentity,
  from: { user?: { id?: string | null; displayName?: string | null } | null; application?: { id?: string | null; displayName?: string | null } | null } | null | undefined,
): Person {
  if (from?.application) return makePerson(user, { id: from.application.id, name: from.application.displayName ?? "App", isApplication: true });
  return makePerson(user, { id: from?.user?.id, name: from?.user?.displayName });
}
