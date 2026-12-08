import type { SourceType } from "@workwrapped/schema";

/**
 * Delegated access-token source. Implemented by the host:
 *  - browser: MSAL-browser `acquireTokenSilent` (fallback to popup/redirect),
 *  - Node: MSAL-node on-behalf-of / device code.
 * Scopes are Microsoft Graph short names (e.g. "Mail.ReadBasic"); MSAL resolves them
 * against https://graph.microsoft.com. The token MUST be delegated (signed-in user).
 */
export interface TokenProvider {
  getToken(scopes: string[]): Promise<string>;
}

/** Minimal fetch signature so both browser fetch and Node's undici fetch (or a fake) fit. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AcquisitionLimits {
  /** Max sources acquired at once (default 4). */
  concurrency: number;
  /** $top for mail message lists (Graph max 1000; responses are metadata-only $select so the max is safe). */
  mailPageSize: number;
  /** $top for calendarView (Graph max 1000). */
  calendarPageSize: number;
  /** Hard cap on records per mail source (sent / received). */
  maxMailMessages: number;
  maxEvents: number;
  /** Teams: max chats enumerated and max messages read per chat. */
  maxChats: number;
  maxMessagesPerChat: number;
  /** Teams channels: max messages read per explicitly selected channel. */
  maxMessagesPerChannel: number;
  /** Files (Search API): page size (max 500) and total cap on search hits read. */
  filePageSize: number;
  maxFiles: number;
  maxTasks: number;
  /** Text excerpt cap (characters) when contentAccess = metadata-and-snippets. */
  snippetChars: number;
  /** Days after period start before a late earliest record is flagged as a retention gap. */
  retentionGapDays: number;
  /** Retry budget per request for 429/503/504. */
  maxRetries: number;
  /**
   * Reading ceiling for the whole run. Sources stop paging once it passes and are marked partial, so
   * their numbers read "at least". Replaces fixed count caps: a heavy mailbox is read in full.
   */
  maxDurationMs: number;
}

export const DEFAULT_LIMITS: AcquisitionLimits = {
  concurrency: 4,
  mailPageSize: 1000,
  calendarPageSize: 1000,
  // No fixed count caps: the reading ceiling (maxDurationMs) bounds a run instead. Files keep a cap
  // because search results are a lower bound anyway.
  maxMailMessages: Number.POSITIVE_INFINITY,
  maxEvents: Number.POSITIVE_INFINITY,
  maxChats: Number.POSITIVE_INFINITY,
  maxMessagesPerChat: Number.POSITIVE_INFINITY,
  maxMessagesPerChannel: Number.POSITIVE_INFINITY,
  filePageSize: 500,
  maxFiles: 5000,
  maxTasks: Number.POSITIVE_INFINITY,
  snippetChars: 280,
  retentionGapDays: 30,
  maxRetries: 5,
  maxDurationMs: 30 * 60_000,
};

/** Teams channel explicitly selected by the user (never enumerated tenant-wide). */
export interface SelectedChannel {
  teamId: string;
  channelId: string;
  teamName?: string;
  channelName?: string;
}

export type ProgressPhase = "started" | "page" | "completed" | "skipped" | "denied" | "failed";

export interface AcquisitionProgress {
  source?: SourceType;
  phase: ProgressPhase;
  recordsRetrieved: number;
  pages: number;
  /** Overall progress across requested sources, 0..100. */
  percent: number;
  message?: string;
  /** How many items the source is expected to hold, when known (mail counts its folders up front). */
  expected?: number;
}
