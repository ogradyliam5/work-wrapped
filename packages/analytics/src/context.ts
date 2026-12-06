import {
  monthsBetween,
  UserPreferences,
  zonedEndExclusive,
  zonedStartOfDay,
  type ChannelMessageRecord,
  type ChatMessageRecord,
  type Dataset,
  type FileRecord,
  type MailRecord,
  type MeetingRecord,
  type Person,
  type ReportingPeriod,
  type SourceCoverage,
  type SourceType,
  type TaskRecord,
  type User,
} from "@workwrapped/schema";
import { resolveOptions, type AnalyseOptions, type ResolvedOptions } from "./options";
import { PeopleIndex } from "./people";
import { escapeRegExp, foldDiacritics } from "./text";
import { toMs, ZonedClock } from "./time";

export interface RecordSet {
  mail: MailRecord[];
  meetings: MeetingRecord[];
  chats: ChatMessageRecord[];
  channel: ChannelMessageRecord[];
  files: FileRecord[];
  tasks: TaskRecord[];
}

/** Everything a stage needs, resolved once. Stages accept either a Dataset or a context. */
export interface AnalysisContext {
  readonly kind: "workwrapped-analysis-context";
  dataset: Dataset;
  user: User;
  period: ReportingPeriod;
  timeZone: string;
  prefs: UserPreferences;
  options: ResolvedOptions;
  /** ISO timestamp used as "now" (deterministic). */
  now: string;
  /** Inclusive period start / exclusive period end, as UTC instants of the user's local days. */
  startMs: number;
  endMs: number;
  months: string[];
  clock: ZonedClock;
  people: PeopleIndex;
  /** True when snippet-level content may be read. */
  snippets: boolean;
  /** Enabled-source records inside the period. */
  records: RecordSet;
  /** Enabled-source records regardless of period (used for "first ever seen"). */
  allRecords: RecordSet;
  coverage: Map<SourceType, SourceCoverage>;
  /** Lower-case tokens of the user's own organisation (from homeDomains). */
  orgTokens: Set<string>;
  isExcludedContent(text: string | undefined): boolean;
  /** Memoisation for intermediate results shared by stages. */
  cache: Map<string, unknown>;
  /** Raw options (for planSlides override etc.). */
  raw: AnalyseOptions;
}

export function isContext(x: unknown): x is AnalysisContext {
  return !!x && typeof x === "object" && (x as { kind?: string }).kind === "workwrapped-analysis-context";
}

export function toContext(input: Dataset | AnalysisContext, options?: AnalyseOptions): AnalysisContext {
  return isContext(input) ? input : createContext(input, options);
}

export function memo<T>(ctx: AnalysisContext, key: string, fn: () => T): T {
  if (ctx.cache.has(key)) return ctx.cache.get(key) as T;
  const v = fn();
  ctx.cache.set(key, v);
  return v;
}

const ALL_SOURCES: Record<SourceType, boolean> = {
  "mail-sent": true,
  "mail-received": true,
  calendar: true,
  "teams-chat": true,
  "teams-channel": true,
  files: true,
  planner: true,
  todo: true,
  transcript: true,
};

export function resolvePreferences(dataset: Dataset, partial?: Partial<UserPreferences>): UserPreferences {
  const prefs = UserPreferences.parse({ userId: dataset.user.id, ...(partial ?? {}) });
  if (!partial?.sources) prefs.sources = { ...ALL_SOURCES };
  return prefs;
}

export function createContext(dataset: Dataset, options: AnalyseOptions = {}): AnalysisContext {
  const timeZone = dataset.user.timeZone || dataset.period.timeZone;
  const prefs = resolvePreferences(dataset, options.preferences);
  const startMs = zonedStartOfDay(dataset.period.start, timeZone).getTime();
  const endMs = zonedEndExclusive(dataset.period.end, timeZone).getTime();
  const now = options.now ? new Date(options.now).toISOString() : new Date(dataset.acquiredAt).toISOString();
  const on = (s: SourceType) => prefs.sources[s] !== false;
  const inPeriod = (iso: string | undefined) => {
    if (!iso) return false;
    const ms = toMs(iso);
    return ms >= startMs && ms < endMs;
  };

  const allRecords: RecordSet = {
    mail: (dataset.mail ?? []).filter((m) => !m.isDraft && on(m.direction === "sent" ? "mail-sent" : "mail-received")),
    meetings: on("calendar") ? [...(dataset.meetings ?? [])] : [],
    chats: on("teams-chat") ? [...(dataset.chats ?? [])] : [],
    channel: on("teams-channel") ? [...(dataset.channelMessages ?? [])] : [],
    files: on("files") ? [...(dataset.files ?? [])] : [],
    tasks: (dataset.tasks ?? []).filter((t) => on(t.source)),
  };
  const records: RecordSet = {
    mail: allRecords.mail.filter((m) => inPeriod(m.sentAt)),
    meetings: allRecords.meetings.filter((m) => inPeriod(m.start)),
    chats: allRecords.chats.filter((c) => inPeriod(c.sentAt)),
    channel: allRecords.channel.filter((c) => inPeriod(c.sentAt)),
    files: allRecords.files.filter((f) => inPeriod(f.modifiedAt) || inPeriod(f.createdAt)),
    tasks: allRecords.tasks.filter((t) => inPeriod(t.createdAt) || inPeriod(t.completedAt)),
  };

  const people = new PeopleIndex(dataset.user, prefs.excludedPeople);
  const seen = (p: Person | undefined) => {
    if (p) people.resolve(p);
  };
  for (const m of allRecords.mail) {
    seen(m.from);
    m.to.forEach(seen);
    m.cc.forEach(seen);
  }
  for (const m of allRecords.meetings) {
    seen(m.organizer);
    m.attendees.forEach(seen);
  }
  for (const c of allRecords.chats) {
    seen(c.from);
    c.members?.forEach(seen);
  }
  for (const c of allRecords.channel) seen(c.from);

  const orgTokens = new Set<string>();
  for (const d of [...(dataset.user.homeDomains ?? []), dataset.user.mail?.split("@")[1] ?? ""]) {
    const label = d.toLowerCase().split(".")[0];
    if (label && label.length > 2) orgTokens.add(label);
  }

  const kw = prefs.excludedKeywords.map((k) => k.trim()).filter(Boolean);
  const kwRe = kw.length ? new RegExp(`\\b(?:${kw.map((k) => escapeRegExp(foldDiacritics(k))).join("|")})\\b`, "i") : undefined;

  return {
    kind: "workwrapped-analysis-context",
    dataset,
    user: dataset.user,
    period: dataset.period,
    timeZone,
    prefs,
    options: resolveOptions(options),
    now,
    startMs,
    endMs,
    months: monthsBetween(dataset.period.start, dataset.period.end),
    clock: new ZonedClock(timeZone),
    people,
    snippets: prefs.contentAccess === "metadata-and-snippets",
    records,
    allRecords,
    coverage: new Map((dataset.coverage ?? []).map((c) => [c.source, c])),
    orgTokens,
    isExcludedContent: (text) => (kwRe && text ? kwRe.test(foldDiacritics(text)) : false),
    cache: new Map(),
    raw: options,
  };
}

/** Body text of a record, only when snippet access is allowed. */
export function bodyOf(ctx: AnalysisContext, r: { bodyPreview?: string; text?: string }): string | undefined {
  if (!ctx.snippets) return undefined;
  return r.bodyPreview ?? r.text;
}

export function totalRecords(rs: RecordSet): number {
  return rs.mail.length + rs.meetings.length + rs.chats.length + rs.channel.length + rs.files.length + rs.tasks.length;
}
