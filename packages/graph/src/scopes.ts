import type { SourceType, UserPreferences } from "@workwrapped/schema";

/**
 * Least-privilege delegated Microsoft Graph permissions per source, verified against
 * Microsoft Learn (see docs/graph-acquisition.md for the URLs).
 *
 * "basic" variants are used in metadata-only mode: Mail.ReadBasic / Calendars.ReadBasic
 * exclude body/bodyPreview by design, which is exactly the privacy posture we want.
 */
export const GRAPH_SCOPES = {
  /** GET /me */
  profile: ["User.Read"],
  /** GET /me/mailboxSettings (time zone, locale) */
  mailboxSettings: ["MailboxSettings.Read"],
  mailMetadata: ["Mail.ReadBasic"],
  mailSnippets: ["Mail.Read"],
  calendarMetadata: ["Calendars.ReadBasic"],
  calendarSnippets: ["Calendars.Read"],
  /** /me/chats + /chats/{id}/messages. Chat.Read is least privileged for messages and covers listing. */
  teamsChat: ["Chat.Read"],
  /** /teams/{id}/channels/{id}/messages — requires ADMIN CONSENT. */
  teamsChannel: ["ChannelMessage.Read.All"],
  /** POST /search/query (driveItem). Search entity table requires Files.Read.All (or Sites.Read.All). */
  files: ["Files.Read.All"],
  /** /me/planner/tasks and /me/todo/lists/{id}/tasks */
  tasks: ["Tasks.Read"],
  /** OneDriveLedgerStore: /me/drive/root:/WorkWrapped/... */
  ledgerStore: ["Files.ReadWrite"],
} as const satisfies Record<string, readonly string[]>;

/** Scopes needed by one source under the given content-access preference. */
export function scopesForSource(source: SourceType, preferences: Pick<UserPreferences, "contentAccess">): string[] {
  const snippets = preferences.contentAccess === "metadata-and-snippets";
  switch (source) {
    case "mail-sent":
    case "mail-received":
      return [...(snippets ? GRAPH_SCOPES.mailSnippets : GRAPH_SCOPES.mailMetadata)];
    case "calendar":
      return [...(snippets ? GRAPH_SCOPES.calendarSnippets : GRAPH_SCOPES.calendarMetadata)];
    case "teams-chat":
      return [...GRAPH_SCOPES.teamsChat];
    case "teams-channel":
      return [...GRAPH_SCOPES.teamsChannel];
    case "files":
      return [...GRAPH_SCOPES.files];
    case "planner":
    case "todo":
      return [...GRAPH_SCOPES.tasks];
    case "transcript":
      return [];
  }
}

/**
 * Full delegated scope set to request up-front (incremental consent is also fine:
 * acquisition asks per source and a refusal only marks that source "denied").
 */
export function scopesFor(preferences: Pick<UserPreferences, "contentAccess" | "sources">, opts: { includeStore?: boolean } = {}): string[] {
  const out = new Set<string>([...GRAPH_SCOPES.profile, ...GRAPH_SCOPES.mailboxSettings]);
  for (const [source, enabled] of Object.entries(preferences.sources ?? {})) {
    if (!enabled) continue;
    for (const s of scopesForSource(source as SourceType, preferences)) out.add(s);
  }
  if (opts.includeStore) for (const s of GRAPH_SCOPES.ledgerStore) out.add(s);
  return [...out].sort();
}
