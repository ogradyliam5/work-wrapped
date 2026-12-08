import type { User as GraphUser, MailboxSettings } from "@microsoft/microsoft-graph-types";
import { decodeGuestUpn, firstNameOf, type User } from "@workwrapped/schema";
import { GraphClient, type GraphClientOptions } from "./client";
import { GRAPH_SCOPES } from "./scopes";
import { toIanaTimeZone } from "./timezones";
import type { FetchLike, TokenProvider } from "./types";

export interface ResolveUserOptions {
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  useBeta?: boolean;
  /** Zone used when mailbox settings are unavailable (default "UTC"). */
  fallbackTimeZone?: string;
  client?: GraphClient;
  sleep?: GraphClientOptions["sleep"];
}

/**
 * The signed-in user: GET /me (User.Read) + GET /me/mailboxSettings (MailboxSettings.Read) for the
 * mailbox time zone and locale. Exchange may return a Windows zone name (default) or an IANA name;
 * both are normalised to IANA. `otherMails` and `proxyAddresses` (readable for /me under User.Read)
 * become `User.aliases`, so the user's other accounts are recognised as them, never as collaborators.
 */
export async function resolveUser(tokenProvider: TokenProvider, opts: ResolveUserOptions = {}): Promise<User> {
  const client =
    opts.client ??
    new GraphClient({ tokenProvider, ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}), ...(opts.signal ? { signal: opts.signal } : {}), ...(opts.sleep ? { sleep: opts.sleep } : {}), useBeta: !!opts.useBeta });
  const me = await client.get<GraphUser>("/me?$select=id,displayName,givenName,mail,userPrincipalName,preferredLanguage,otherMails,proxyAddresses", [...GRAPH_SCOPES.profile]);
  let settings: MailboxSettings | undefined;
  try {
    settings = await client.get<MailboxSettings>("/me/mailboxSettings", [...GRAPH_SCOPES.mailboxSettings]);
  } catch {
    settings = undefined; // no mailbox / not consented: fall back below
  }
  const displayName = me.displayName?.trim() || me.userPrincipalName || "You";
  const mail = me.mail ?? (me.userPrincipalName?.includes("@") ? me.userPrincipalName : undefined);
  const domain = mail?.split("@")[1]?.toLowerCase();
  const user: User = {
    id: me.id ?? "me",
    displayName,
    firstName: me.givenName?.trim() || firstNameOf(displayName),
    timeZone: toIanaTimeZone(settings?.timeZone, opts.fallbackTimeZone ?? "UTC"),
    locale: settings?.language?.locale ?? me.preferredLanguage ?? "en-GB",
    homeDomains: domain ? [domain] : [],
  };
  if (mail) user.mail = mail;
  user.aliases = userAliases(me);
  return user;
}

/** mail, UPN, otherMails and SMTP proxy addresses: lower-cased, de-duplicated, guest UPNs also decoded. */
export function userAliases(me: Pick<GraphUser, "mail" | "userPrincipalName" | "otherMails" | "proxyAddresses">): string[] {
  const out = new Set<string>();
  const add = (a: string | null | undefined) => {
    const v = a?.trim().toLowerCase();
    if (!v || !v.includes("@")) return;
    out.add(v);
    out.add(decodeGuestUpn(v).toLowerCase());
  };
  add(me.mail);
  add(me.userPrincipalName);
  for (const a of me.otherMails ?? []) add(a);
  for (const p of me.proxyAddresses ?? []) if (/^smtp:/i.test(p)) add(p.slice(5));
  return [...out];
}
