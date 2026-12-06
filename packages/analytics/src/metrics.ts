import {
  FILE_FAMILIES,
  FileFamily,
  FileLocation,
  fileFamilyOf,
  MONTH_NAMES,
  WEEKDAY_NAMES,
  type Completeness,
  type Dataset,
  type Metric,
  type SourceType,
} from "@workwrapped/schema";
import { collaboratorStats, isFrequent } from "./collaboration";
import { memo, toContext, type AnalysisContext } from "./context";
import { countedMeetings, isAttending } from "./interactions";
import { clipIntervals, mergeIntervals, totalDuration, type Interval } from "./intervals";
import type { AnalyseOptions } from "./options";
import { quarterOf, toMs, HOUR_MS } from "./time";

/** Completeness of a count derived from the given sources (see docs/metrics.md). */
export function completenessFor(ctx: AnalysisContext, sources: readonly SourceType[], opts: { searchBased?: boolean } = {}): Completeness | undefined {
  let anyUsable = false;
  let partial = false;
  let lower = !!opts.searchBased;
  for (const s of sources) {
    const c = ctx.coverage.get(s);
    const enabled = ctx.prefs.sources[s] !== false;
    if (!enabled) {
      partial = true;
      continue;
    }
    if (!c) {
      anyUsable = true;
      continue;
    }
    if (c.status === "complete" || c.status === "partial") {
      anyUsable = true;
      if (c.status === "partial" || !c.exhaustive || c.retentionGapDetected) lower = true;
    } else partial = true;
  }
  if (!anyUsable) return undefined;
  if (partial) return "partial";
  return lower ? "lower-bound" : "complete";
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** An activity unit: one sent message, one attended/organised meeting, one file you last modified, one completed task. */
export interface ActivityUnit {
  ms: number;
  source: SourceType;
}

export function activityUnits(ctx: AnalysisContext): ActivityUnit[] {
  return memo(ctx, "activityUnits", () => {
    const out: ActivityUnit[] = [];
    const inP = (ms: number) => ms >= ctx.startMs && ms < ctx.endMs;
    for (const m of ctx.records.mail) if (m.direction === "sent") out.push({ ms: toMs(m.sentAt), source: "mail-sent" });
    for (const c of ctx.records.chats) if (c.isFromMe && c.messageType !== "systemEventMessage") out.push({ ms: toMs(c.sentAt), source: "teams-chat" });
    for (const c of ctx.records.channel) if (c.isFromMe) out.push({ ms: toMs(c.sentAt), source: "teams-channel" });
    for (const m of countedMeetings(ctx)) if (isAttending(m) || m.responseStatus === "tentativelyAccepted") out.push({ ms: toMs(m.start), source: "calendar" });
    for (const f of ctx.records.files) {
      const mod = toMs(f.modifiedAt);
      const cre = toMs(f.createdAt);
      if (f.lastModifiedByMe && inP(mod)) out.push({ ms: mod, source: "files" });
      else if (f.createdByMe && inP(cre)) out.push({ ms: cre, source: "files" });
    }
    for (const t of ctx.records.tasks) {
      if (t.status !== "completed" || !t.completedAt) continue;
      const ms = toMs(t.completedAt);
      if (inP(ms)) out.push({ ms, source: t.source });
    }
    return out.sort((a, b) => a.ms - b.ms);
  });
}

/** Activity units per month (every period month present, zero-filled). */
export function monthlyActivity(ctx: AnalysisContext): Record<string, number> {
  return memo(ctx, "monthlyActivity", () => {
    const out: Record<string, number> = Object.fromEntries(ctx.months.map((m) => [m, 0]));
    for (const u of activityUnits(ctx)) {
      const k = ctx.clock.monthKey(u.ms);
      if (k in out) out[k]!++;
    }
    return out;
  });
}

/** Merged (union) scheduled meeting intervals clipped to the period. */
export function mergedMeetingIntervals(ctx: AnalysisContext): Interval[] {
  return memo(ctx, "mergedMeetingIntervals", () =>
    mergeIntervals(clipIntervals(countedMeetings(ctx).map((m) => ({ start: toMs(m.start), end: toMs(m.end) })), ctx.startMs, ctx.endMs)),
  );
}

export function isAfterHours(ctx: AnalysisContext, ms: number): boolean {
  const { startHour, endHour, includeWeekends } = ctx.prefs.afterHours;
  const p = ctx.clock.parts(ms);
  if (includeWeekends && (p.weekday === 0 || p.weekday === 6)) return true;
  if (startHour === endHour) return false;
  return startHour > endHour ? p.hour >= startHour || p.hour < endHour : p.hour >= startHour && p.hour < endHour;
}

function byMonth(ctx: AnalysisContext, times: Iterable<number>, weight?: (i: number) => number): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(ctx.months.map((m) => [m, 0]));
  let i = 0;
  for (const ms of times) {
    const k = ctx.clock.monthKey(ms);
    if (k in out) out[k]! += weight ? weight(i) : 1;
    i++;
  }
  return out;
}

/** Compute every factual metric. Metrics whose sources are unavailable are omitted rather than reported as zero. */
export function computeMetrics(input: Dataset | AnalysisContext, options?: AnalyseOptions): Metric[] {
  const ctx = toContext(input, options);
  return memo(ctx, "metrics", () => buildMetrics(ctx));
}

function buildMetrics(ctx: AnalysisContext): Metric[] {
  const period = { start: ctx.period.start, end: ctx.period.end };
  const metrics: Metric[] = [];
  const add = (m: Omit<Metric, "period" | "provenance" | "completeness"> & { completeness: Completeness | undefined; provenance?: Metric["provenance"] }) => {
    if (!m.completeness) return;
    metrics.push({ ...m, period, provenance: m.provenance ?? "deterministic", completeness: m.completeness });
  };
  const { records } = ctx;

  // ---- Mail ----
  const sent = records.mail.filter((m) => m.direction === "sent");
  add({
    id: "mail.sent",
    label: "Emails sent",
    value: sent.length,
    unit: "count",
    definition: "Emails you sent that are still in your mailbox (retained), excluding drafts.",
    calculation: "count(mail where direction = sent and not draft and sentAt in period)",
    sources: ["mail-sent"],
    completeness: completenessFor(ctx, ["mail-sent"]),
    breakdown: byMonth(ctx, sent.map((m) => toMs(m.sentAt))),
  });
  const received = records.mail.filter((m) => m.direction === "received");
  const isAutomatedMail = (m: (typeof received)[number]) => {
    if (m.isAutomated) return true;
    return ctx.people.resolve(m.from).nonPerson;
  };
  const human = received.filter((m) => !isAutomatedMail(m));
  const automated = received.length - human.length;
  add({
    id: "mail.received",
    label: "Emails received from people",
    value: human.length,
    unit: "count",
    definition: "Emails you received from people in the folders we measured. Automated mail, bots, newsletters and distribution-list broadcasts are counted separately.",
    calculation: "count(mail where direction = received and sender is a person and not isAutomated)",
    sources: ["mail-received"],
    completeness: completenessFor(ctx, ["mail-received"]),
    breakdown: byMonth(ctx, human.map((m) => toMs(m.sentAt))),
  });
  add({
    id: "mail.received.automated",
    label: "Automated and broadcast emails received",
    value: automated,
    unit: "count",
    definition: "Emails from bots, services, no-reply addresses, newsletters and distribution lists. Kept separate so they never inflate your collaboration figures.",
    calculation: "count(mail where direction = received and (isAutomated or sender kind in bot/service/group or address matches no-reply/notification/newsletter/all-* patterns))",
    sources: ["mail-received"],
    completeness: completenessFor(ctx, ["mail-received"]),
  });

  // ---- Teams ----
  const chatSent = records.chats.filter((c) => c.isFromMe && c.messageType !== "systemEventMessage");
  add({
    id: "chat.sent",
    label: "Teams chat messages sent",
    value: chatSent.length,
    unit: "count",
    definition: "Messages you posted in Teams 1:1, group and meeting chats (system messages excluded).",
    calculation: "count(chat messages where isFromMe and messageType != systemEventMessage)",
    sources: ["teams-chat"],
    completeness: completenessFor(ctx, ["teams-chat"]),
    breakdown: byMonth(ctx, chatSent.map((c) => toMs(c.sentAt))),
  });
  const chatIds = new Set(records.chats.map((c) => c.chatId));
  const chatTypes: Record<string, number> = {};
  const seenChat = new Set<string>();
  for (const c of records.chats) {
    if (seenChat.has(c.chatId)) continue;
    seenChat.add(c.chatId);
    chatTypes[c.chatType] = (chatTypes[c.chatType] ?? 0) + 1;
  }
  add({
    id: "chat.conversations",
    label: "Teams conversations",
    value: chatIds.size,
    unit: "count",
    definition: "Distinct Teams chats (1:1, group or meeting chat) with at least one message in the period.",
    calculation: "count(distinct chatId with a retained message in period)",
    sources: ["teams-chat"],
    completeness: completenessFor(ctx, ["teams-chat"]),
    breakdown: chatTypes,
  });
  if (ctx.prefs.sources["teams-channel"] !== false && (ctx.coverage.get("teams-channel")?.status !== "not-requested" || records.channel.length > 0)) {
    const posts = records.channel.filter((c) => c.isFromMe);
    add({
      id: "channel.posts",
      label: "Teams channel posts",
      value: posts.length,
      unit: "count",
      definition: "Posts and replies you made in Teams channels we could read.",
      calculation: "count(channel messages where isFromMe)",
      sources: ["teams-channel"],
      completeness: completenessFor(ctx, ["teams-channel"]),
      breakdown: byMonth(ctx, posts.map((c) => toMs(c.sentAt))),
    });
  }

  // ---- Meetings ----
  const meetings = countedMeetings(ctx);
  const calCompleteness = completenessFor(ctx, ["calendar"]);
  add({
    id: "meetings.count",
    label: "Scheduled meetings",
    value: meetings.length,
    unit: "count",
    definition: "Meetings on your calendar, counting each occurrence of a recurring series individually. Cancelled meetings, meetings you declined, all-day events and out-of-office blocks are excluded. This is what was scheduled, not proof of attendance.",
    calculation: "count(calendar events where not cancelled, response != declined, not all-day, showAs != oof, type != seriesMaster; deduplicated by id and iCalUId+start)",
    sources: ["calendar"],
    completeness: calCompleteness,
    breakdown: byMonth(ctx, meetings.map((m) => toMs(m.start))),
  });
  const merged = mergedMeetingIntervals(ctx);
  const hoursByMonth: Record<string, number> = Object.fromEntries(ctx.months.map((m) => [m, 0]));
  for (const i of merged) {
    const k = ctx.clock.monthKey(i.start);
    if (k in hoursByMonth) hoursByMonth[k]! += (i.end - i.start) / HOUR_MS;
  }
  for (const k of Object.keys(hoursByMonth)) hoursByMonth[k] = round1(hoursByMonth[k]!);
  add({
    id: "meetings.hours",
    label: "Scheduled meeting time",
    value: round1(totalDuration(merged) / HOUR_MS),
    unit: "hours",
    definition: "Total time covered by your scheduled meetings. Overlapping or double-booked meetings are merged so no minute is counted twice. Scheduled time, not attendance.",
    calculation: "sum(duration(union of [start,end) of counted meetings clipped to the period)) / 1h",
    sources: ["calendar"],
    completeness: calCompleteness,
    breakdown: hoursByMonth,
  });
  const participants = new Set<string>();
  for (const m of meetings) {
    for (const a of m.attendees) {
      if (a.type === "resource") continue;
      const r = ctx.people.resolve(a);
      if (!r.isMe && !r.nonPerson) participants.add(r.key);
    }
    if (m.organizer) {
      const o = ctx.people.resolve(m.organizer);
      if (!o.isMe && !o.nonPerson) participants.add(o.key);
    }
  }
  add({
    id: "meetings.participants",
    label: "People you shared meetings with",
    value: participants.size,
    unit: "people",
    definition: "Distinct people (not rooms, groups or bots) invited to the scheduled meetings counted above.",
    calculation: "count(distinct attendee or organiser identity across counted meetings, excluding you, resources, groups and bots)",
    sources: ["calendar"],
    completeness: calCompleteness,
  });
  const series = new Set(meetings.filter((m) => m.seriesMasterId).map((m) => m.seriesMasterId!));
  add({
    id: "meetings.recurringSeries",
    label: "Recurring meeting series",
    value: series.size,
    unit: "count",
    definition: "Distinct recurring meeting series with at least one counted occurrence in the period.",
    calculation: "count(distinct seriesMasterId among counted meetings)",
    sources: ["calendar"],
    completeness: calCompleteness,
  });
  const organised = meetings.filter((m) => m.isOrganizer || m.responseStatus === "organizer");
  add({
    id: "meetings.organised",
    label: "Meetings you organised",
    value: organised.length,
    unit: "count",
    definition: "Counted scheduled meetings (see Scheduled meetings) where you are the organiser. Each recurring occurrence counts individually.",
    calculation: "count(counted meetings where isOrganizer or responseStatus = organizer)",
    sources: ["calendar"],
    completeness: calCompleteness,
    breakdown: byMonth(ctx, organised.map((m) => toMs(m.start))),
  });

  // ---- Collaboration ----
  const collabSources: SourceType[] = ["mail-sent", "mail-received", "teams-chat", "calendar", "teams-channel"];
  const collabCompleteness = completenessFor(ctx, collabSources);
  const stats = collaboratorStats(ctx);
  const firstMonthBreakdown = (list: typeof stats) => byMonth(ctx, list.map((s) => s.firstDirect));
  add({
    id: "collaborators.total",
    label: "Direct collaborators",
    value: stats.length,
    unit: "people",
    definition: "People you interacted with directly: 1:1 mail or chat, being on the To line of small threads (6 or fewer recipients), replies in threads you took part in, small group chats, and meetings of 8 or fewer people that you organised or accepted. Large meetings (over 15), distribution lists, bots and services never count.",
    calculation: "count(distinct person with >= 1 direct interaction in period)",
    sources: collabSources,
    completeness: collabCompleteness,
  });
  const newOnes = stats.filter((s) => s.isNew);
  add({
    id: "collaborators.new",
    label: "New collaborators",
    value: newOnes.length,
    unit: "people",
    definition: `People whose first direct interaction falls inside the period and who do not appear anywhere in the first ${ctx.options.thresholds.newCollaboratorBaselineDays} days of your retained data. Limitation: someone you worked with before your retained data begins, but not in those first days, can still appear as new.`,
    calculation: "count(person where firstDirect in period and firstSeenAny >= max(retainedStart + baselineDays, periodStart))",
    sources: collabSources,
    completeness: collabCompleteness,
    breakdown: firstMonthBreakdown(newOnes),
  });
  const frequent = stats.filter((s) => isFrequent(ctx, s));
  add({
    id: "collaborators.frequent",
    label: "Frequent collaborators",
    value: frequent.length,
    unit: "people",
    definition: `People you interacted with directly in at least ${Math.max(2, Math.ceil(ctx.months.length / 2))} different months of the period (spread over time, not raw message volume).`,
    calculation: "count(person where distinct months with a direct interaction >= max(2, ceil(periodMonths / 2)))",
    sources: collabSources,
    completeness: collabCompleteness,
  });
  const streaks = [...stats].sort((a, b) => b.longestStreakWeeks - a.longestStreakWeeks || a.ref.name.localeCompare(b.ref.name));
  const topStreak = streaks[0];
  add({
    id: "collaborators.longestStreak",
    label: "Longest collaboration streak",
    value: topStreak?.longestStreakWeeks ?? 0,
    unit: "weeks",
    valueLabel: topStreak?.ref.name,
    definition: "The longest run of consecutive calendar weeks in which you had at least one direct interaction with the same person.",
    calculation: "max over people of the longest run of consecutive local weeks containing a direct interaction",
    sources: collabSources,
    completeness: collabCompleteness,
    breakdown: Object.fromEntries(streaks.slice(0, 5).map((s) => [s.ref.name, s.longestStreakWeeks])),
  });

  // ---- Activity rhythm ----
  const units = activityUnits(ctx);
  const unitSources: SourceType[] = ["mail-sent", "teams-chat", "teams-channel", "calendar", "files", "planner", "todo"];
  const presentUnitSources = unitSources.filter((s) => ctx.prefs.sources[s] !== false && ctx.coverage.get(s)?.status !== "not-requested");
  const actCompleteness = completenessFor(ctx, presentUnitSources, { searchBased: ctx.records.files.some((f) => f.fromSearch) });
  const months = monthlyActivity(ctx);
  const unitDef =
    "An activity unit is one message you sent (email, chat or channel post), one meeting you organised or accepted, one file you last modified (or created), or one task you completed. It describes rhythm, not productivity.";
  add({
    id: "activity.byMonth",
    label: "Activity units",
    value: units.length,
    unit: "count",
    definition: unitDef,
    calculation: "count(sent mail) + count(sent chat/channel messages) + count(counted meetings organised/accepted/tentative) + count(files last modified or created by you) + count(tasks completed)",
    sources: presentUnitSources,
    completeness: actCompleteness,
    breakdown: months,
  });
  const quarters: Record<string, number> = {};
  for (const [m, v] of Object.entries(months)) quarters[quarterOf(m)] = (quarters[quarterOf(m)] ?? 0) + v;
  add({
    id: "activity.byQuarter",
    label: "Activity by quarter",
    value: units.length,
    unit: "count",
    definition: `${unitDef} Grouped by calendar quarter in your time zone.`,
    calculation: "activity units grouped by local calendar quarter",
    sources: presentUnitSources,
    completeness: actCompleteness,
    breakdown: quarters,
  });
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  for (const u of units) weekdayCounts[ctx.clock.parts(u.ms).weekday]!++;
  const weekdayBreakdown: Record<string, number> = {};
  for (const d of [1, 2, 3, 4, 5, 6, 0]) weekdayBreakdown[WEEKDAY_NAMES[d]!] = weekdayCounts[d]!;
  add({
    id: "activity.byWeekday",
    label: "Activity by weekday",
    value: units.length,
    unit: "count",
    definition: `${unitDef} Grouped by local weekday.`,
    calculation: "activity units grouped by weekday in your time zone",
    sources: presentUnitSources,
    completeness: actCompleteness,
    breakdown: weekdayBreakdown,
  });
  if (units.length > 0) {
    const peakMonth = Object.entries(months).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]!;
    const monthNo = Number(peakMonth[0].split("-")[1]);
    add({
      id: "activity.peakMonth",
      label: "Busiest month",
      value: monthNo,
      unit: "month",
      valueLabel: `${MONTH_NAMES[monthNo - 1]} ${peakMonth[0].split("-")[0]}`,
      definition: `The month with the most activity units (${peakMonth[1]}). ${unitDef}`,
      calculation: "argmax over months of activity units (ties: earliest month)",
      sources: presentUnitSources,
      completeness: actCompleteness,
    });
    let peakDay = 1;
    for (const d of [1, 2, 3, 4, 5, 6, 0]) if (weekdayCounts[d]! > weekdayCounts[peakDay]!) peakDay = d;
    add({
      id: "activity.peakWeekday",
      label: "Busiest weekday",
      value: peakDay,
      unit: "weekday",
      valueLabel: WEEKDAY_NAMES[peakDay],
      definition: `The weekday with the most activity units (${weekdayCounts[peakDay]}). 0 = Sunday … 6 = Saturday. ${unitDef}`,
      calculation: "argmax over local weekdays of activity units (ties: earliest weekday from Monday)",
      sources: presentUnitSources,
      completeness: actCompleteness,
    });
  }

  // ---- Files & tasks ----
  const searchBased = records.files.some((f) => f.fromSearch);
  const filesCompleteness = completenessFor(ctx, ["files"], { searchBased });
  const inP = (iso: string) => {
    const ms = toMs(iso);
    return ms >= ctx.startMs && ms < ctx.endMs;
  };
  const created = records.files.filter((f) => f.createdByMe && inP(f.createdAt));
  const modified = records.files.filter((f) => f.lastModifiedByMe && inP(f.modifiedAt));
  const lb = filesCompleteness === "lower-bound" ? "at least " : "";
  add({
    id: "files.created",
    label: "Files created",
    value: created.length,
    unit: "count",
    definition: `${lb ? "At least this many" : "Number of"} files you created in OneDrive, SharePoint or Teams during the period.${lb ? " File results come from search, which is not exhaustive, so this is a lower bound and never an exact total." : ""}`,
    calculation: "count(distinct files where createdByMe and createdAt in period)",
    sources: ["files"],
    completeness: filesCompleteness,
    breakdown: byMonth(ctx, created.map((f) => toMs(f.createdAt))),
  });
  const touched = records.files.filter((f) => (f.lastModifiedByMe && inP(f.modifiedAt)) || (f.createdByMe && inP(f.createdAt)));
  add({
    id: "files.touched",
    label: "Files you created or worked on",
    value: touched.length,
    unit: "count",
    definition: `${lb ? "At least this many" : "Number of"} distinct files you created during the period or whose most recent modification in the period was yours. Only the last modifier is visible, so earlier edits to files someone else changed later are not counted.${lb ? " File results come from search, which is not exhaustive, so this is a lower bound and never an exact total." : ""}`,
    calculation: "count(distinct files where (lastModifiedByMe and modifiedAt in period) or (createdByMe and createdAt in period))",
    sources: ["files"],
    completeness: filesCompleteness,
    breakdown: byMonth(ctx, touched.map((f) => toMs(f.lastModifiedByMe && inP(f.modifiedAt) ? f.modifiedAt : f.createdAt))),
    valueLabel: `${modified.length} last modified by you`,
  });
  // Breakdowns of the same `touched` set. Site names may be shown; file names never are.
  const lbSet = lb ? " File results come from search, which is not exhaustive, so these counts are lower bounds." : "";
  const byLocation: Record<string, number> = Object.fromEntries(FileLocation.options.map((l) => [l, 0]));
  const byType: Record<string, number> = Object.fromEntries(FileFamily.options.map((f) => [f, 0]));
  const siteCounts = new Map<string, number>();
  for (const f of touched) {
    byLocation[f.location in byLocation ? f.location : "unknown"]!++;
    byType[fileFamilyOf(f.name)]!++;
    const site = f.siteName?.trim();
    if (site && (f.location === "sharepoint" || f.location === "teams")) siteCounts.set(site, (siteCounts.get(site) ?? 0) + 1);
  }
  add({
    id: "files.byLocation",
    label: "Where your files lived",
    value: touched.length,
    unit: "count",
    definition: `The files you created or worked on (as counted in "Files you created or worked on"), grouped by where they live: OneDrive, SharePoint or Teams, or unknown when the source didn't say.${lbSet}`,
    calculation: "count(files.touched) grouped by location (onedrive | sharepoint | teams | unknown)",
    sources: ["files"],
    completeness: filesCompleteness,
    breakdown: byLocation,
  });
  const familyLabels = FileFamily.options.filter((f) => f !== "other").map((f) => FILE_FAMILIES[f].label);
  add({
    id: "files.byType",
    label: "Files by type",
    value: touched.length,
    unit: "count",
    definition: `The files you created or worked on, grouped by file extension into ${familyLabels.join(", ")} and other.${lbSet}`,
    calculation: "count(files.touched) grouped by fileFamilyOf(extension of the file name)",
    sources: ["files"],
    completeness: filesCompleteness,
    breakdown: byType,
  });
  const sites = [...siteCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  add({
    id: "files.topSites",
    label: "SharePoint and Teams sites",
    value: siteCounts.size,
    unit: "count",
    valueLabel: sites[0]?.[0],
    definition: `The number of SharePoint and Teams sites holding files you created or worked on. The breakdown lists up to three sites with the most of those files. Only site names are shown, never file names.${lbSet}`,
    calculation: "count(distinct siteName among files.touched where location in (sharepoint, teams)); breakdown = top 3 siteName by file count (ties: alphabetical)",
    sources: ["files"],
    completeness: filesCompleteness,
    breakdown: Object.fromEntries(sites.slice(0, 3)),
  });
  // Files that AI tools produced, recognised only by where those tools save files. Usage, never productivity.
  const madeWith: Record<string, number> = { "copilot-chat": 0, cowork: 0 };
  for (const f of touched) if (f.madeWith && f.madeWith in madeWith) madeWith[f.madeWith]!++;
  add({
    id: "files.madeWithAi",
    label: "Files made with Copilot or Cowork",
    value: madeWith["copilot-chat"]! + madeWith.cowork!,
    unit: "count",
    definition: `The files you created or worked on that Microsoft 365 Copilot Chat or Cowork produced, recognised by where those tools save files (the "Microsoft Copilot Chat Files" folder, and Cowork task folders in your OneDrive). It shows how you used these tools, not how productive you were.${lbSet}`,
    calculation: "count(files.touched where madeWith is set) grouped by madeWith (copilot-chat | cowork)",
    sources: ["files"],
    completeness: filesCompleteness,
    breakdown: madeWith,
  });
  const coworkTasks = new Set(records.files.map((f) => f.coworkTask?.trim().toLowerCase()).filter((t): t is string => !!t));
  add({
    id: "cowork.tasks",
    label: "Cowork tasks",
    value: coworkTasks.size,
    unit: "count",
    definition: `Distinct Cowork tasks (task folders in your OneDrive) with files created or changed during the period. A count of pieces of work, not a measure of productivity.${lb ? " File results come from search, which is not exhaustive, so this is a lower bound." : ""}`,
    calculation: "count(distinct coworkTask among files with createdAt or modifiedAt in period)",
    sources: ["files"],
    completeness: filesCompleteness,
  });
  const done = records.tasks.filter((t) => t.status === "completed" && t.completedAt && inP(t.completedAt));
  const bySource: Record<string, number> = {};
  for (const t of done) bySource[t.source] = (bySource[t.source] ?? 0) + 1;
  add({
    id: "tasks.completed",
    label: "Tasks completed",
    value: done.length,
    unit: "count",
    definition: "Planner and To Do tasks marked complete during the period.",
    calculation: "count(tasks where status = completed and completedAt in period)",
    sources: ["planner", "todo"],
    completeness: completenessFor(ctx, ["planner", "todo"]),
    breakdown: bySource,
  });

  // ---- After-hours scheduled time ----
  const { startHour, endHour, includeWeekends } = ctx.prefs.afterHours;
  let afterMs = 0;
  const STEP = 60_000;
  for (const i of merged) for (let t = i.start; t < i.end; t += STEP) if (isAfterHours(ctx, t)) afterMs += Math.min(STEP, i.end - t);
  const ahDef = `outside your working hours (before ${String(endHour).padStart(2, "0")}:00 or from ${String(startHour).padStart(2, "0")}:00${includeWeekends ? ", plus weekends" : ""}, in your time zone)`;
  add({
    id: "afterHours.scheduledMeetingHours",
    label: "Scheduled meeting time outside working hours",
    value: round1(afterMs / HOUR_MS),
    unit: "hours",
    definition: `Scheduled meeting time (merged, never double counted) that falls ${ahDef}. Based on the calendar, not on when you actually worked. Configurable in your preferences.`,
    calculation: "minutes of the merged meeting intervals whose local wall-clock time is after-hours / 60",
    sources: ["calendar"],
    completeness: calCompleteness,
  });
  const afterMeetings = meetings.filter((m) => isAfterHours(ctx, toMs(m.start)));
  add({
    id: "afterHours.scheduledMeetings",
    label: "Meetings scheduled outside working hours",
    value: afterMeetings.length,
    unit: "count",
    definition: `Counted meetings whose scheduled start falls ${ahDef}.`,
    calculation: "count(counted meetings where local start time is after-hours)",
    sources: ["calendar"],
    completeness: calCompleteness,
    breakdown: byMonth(ctx, afterMeetings.map((m) => toMs(m.start))),
  });

  return metrics;
}
