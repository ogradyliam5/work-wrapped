import {
  firstNameOf,
  localParts,
  seededRandom,
  stableHash,
  zonedStartOfDay,
  type ChannelMessageRecord,
  type ChatMessageRecord,
  type ContentAccess,
  type Dataset,
  type FileRecord,
  type MailRecord,
  type MeetingRecord,
  type Person,
  type ReportingPeriod,
  type SourceCoverage,
  type TaskRecord,
} from "@workwrapped/schema";
import { byKey, CAST, ME, person } from "./people";
import {
  BOT_SUBJECTS,
  GENERAL_SUBJECTS,
  LEAVE,
  LEAVE_2,
  NEW_COLLEAGUES,
  NON_WORKING,
  ORG_SERIES,
  PROJECTS,
  SCRIPTED,
  COPILOT_CHAT_FILES,
  COWORK_TASKS,
  type AiFileDef,
  type SeriesDef,
} from "./scenario";

export interface DemoOptions {
  seed?: string;
  year?: number;
  /** Inclusive end date (YYYY-MM-DD). Defaults to 5 December of `year`. */
  endDate?: string;
  timeZone?: string;
  /** Activity multiplier (1 = realistic full year, ~15k records). */
  scale?: number;
  contentAccess?: ContentAccess;
  /** Simulate a source the user did not grant (coverage "denied"). */
  deniedSources?: Array<"teams-channel" | "planner" | "todo" | "files">;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function generateDemoDataset(options: DemoOptions = {}): Dataset {
  const year = options.year ?? 2026;
  const tz = options.timeZone ?? "Europe/Dublin";
  const endDate = options.endDate ?? `${year}-12-05`;
  const scale = options.scale ?? 1;
  const snippets = (options.contentAccess ?? "metadata-and-snippets") === "metadata-and-snippets";
  const denied = new Set(options.deniedSources ?? []);
  const rand = seededRandom(options.seed ?? "workwrapped-demo");

  const poisson = (lambda: number): number => {
    const l = Math.exp(-lambda * scale);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rand();
    } while (p > l && k < 200);
    return k - 1;
  };
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)] as T;
  const pickN = <T,>(arr: readonly T[], n: number): T[] => {
    const copy = [...arr];
    const out: T[] = [];
    while (out.length < n && copy.length) out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0] as T);
    return out;
  };

  const at = (date: string, hour: number, minute = 0) =>
    new Date(zonedStartOfDay(date, tz).getTime() + (hour * 60 + minute) * 60_000).toISOString();
  const workHour = () => {
    const r = rand();
    if (r < 0.04) return 18 + Math.floor(rand() * 4); // occasional evening
    if (r < 0.06) return 7;
    return 8 + Math.floor(rand() * 10);
  };

  const period: ReportingPeriod = {
    kind: "calendar-year",
    start: `${year}-01-01`,
    end: endDate,
    timeZone: tz,
    label: String(year),
  };

  // Enumerate days.
  const days: string[] = [];
  for (let d = new Date(Date.UTC(year, 0, 1)); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const key = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    if (key > endDate) break;
    days.push(key);
  }
  const md = (date: string) => date.slice(5);
  const inRange = (date: string, r: { from: string; to: string }) => md(date) >= r.from && md(date) <= r.to;
  const onLeave = (date: string) => inRange(date, LEAVE) || inRange(date, LEAVE_2);
  const isWorkday = (date: string) => {
    const wd = localParts(at(date, 12), tz).weekday;
    return wd >= 1 && wd <= 5 && !NON_WORKING.has(md(date));
  };

  const mail: MailRecord[] = [];
  const meetings: MeetingRecord[] = [];
  const chats: ChatMessageRecord[] = [];
  const channelMessages: ChannelMessageRecord[] = [];
  const files = new Map<string, FileRecord>();
  const tasks: TaskRecord[] = [];
  let seq = 0;
  const id = (p: string) => `${p}-${(++seq).toString(36)}`;
  const me = person("me");
  const link = (kind: string, rid: string) => `https://contoso.example/${kind}/${rid}`;

  const conversationFor = new Map<string, string>();
  const normSubject = (s: string) => s.replace(/^(re|fw|fwd):\s*/gi, "").trim().toLowerCase();

  function addMail(args: { date: string; hour: number; minute?: number; direction: "sent" | "received"; from: Person; to: Person[]; cc?: Person[]; subject: string; text?: string; importance?: "high"; isAutomated?: boolean }) {
    const rid = id("msg");
    const key = normSubject(args.subject);
    let conv = conversationFor.get(key);
    if (!conv || rand() < 0.15) {
      conv = `conv-${stableHash(key + rid)}`;
      conversationFor.set(key, conv);
    }
    mail.push({
      kind: "mail",
      id: rid,
      conversationId: conv,
      subject: args.subject,
      sentAt: at(args.date, args.hour, args.minute ?? Math.floor(rand() * 60)),
      direction: args.direction,
      from: args.from,
      to: args.to,
      cc: args.cc ?? [],
      bodyPreview: snippets ? args.text : undefined,
      importance: args.importance ?? "normal",
      hasAttachments: rand() < 0.12,
      isAutomated: args.isAutomated,
      webLink: link("mail", rid),
    });
  }

  const chatIds = new Map<string, { id: string; type: "oneOnOne" | "group"; members: Person[] }>();
  function chatFor(topic: string, members: string[]): { id: string; type: "oneOnOne" | "group"; members: Person[] } {
    const key = members.length === 1 ? `1:1:${members[0]}` : `g:${topic}`;
    let c = chatIds.get(key);
    if (!c) {
      c = { id: `19:${stableHash(key)}@thread.v2`, type: members.length === 1 ? "oneOnOne" : "group", members: [me, ...members.map(person)] };
      chatIds.set(key, c);
    }
    return c;
  }
  function addChat(args: { date: string; hour: number; topic: string; members: string[]; fromKey: string; text: string }) {
    const c = chatFor(args.topic, args.members);
    const rid = id("chatmsg");
    chats.push({
      kind: "chat",
      id: rid,
      chatId: c.id,
      chatType: c.type,
      topic: c.type === "group" ? args.topic : undefined,
      sentAt: at(args.date, args.hour, Math.floor(rand() * 60)),
      from: person(args.fromKey),
      isFromMe: args.fromKey === "me",
      members: c.members,
      text: snippets ? args.text : undefined,
      messageType: "message",
      webLink: link("chat", rid),
    });
  }

  function touchFile(name: string, date: string, project: string | undefined, byMe: boolean) {
    const fid = `file-${stableHash(name)}`;
    const when = at(date, workHour());
    const existing = files.get(fid);
    if (existing) {
      if (when > existing.modifiedAt) {
        existing.modifiedAt = when;
        existing.lastModifiedByMe = byMe;
      }
      return;
    }
    const createdInYear = rand() < 0.75;
    files.set(fid, {
      kind: "file",
      id: fid,
      name,
      path: project ? `/sites/${project}/Shared Documents` : "/personal/niamh_kelly/Documents",
      createdAt: createdInYear ? when : `${year - 1}-11-0${1 + Math.floor(rand() * 8)}T10:00:00.000Z`,
      modifiedAt: when,
      createdByMe: byMe && rand() < 0.6,
      lastModifiedByMe: byMe,
      location: project ? "sharepoint" : "onedrive",
      siteName: project ? PROJECTS.find((p) => p.key === project)?.name : undefined,
      webUrl: link("file", fid),
      size: 20_000 + Math.floor(rand() * 2_000_000),
      fromSearch: true,
    });
  }

  // ---------- Recurring series ----------
  function expandSeries(s: SeriesDef) {
    const masterId = `series-${stableHash(s.subject)}`;
    let count = 0;
    for (const date of days) {
      if (!inRange(date, { from: s.from, to: s.to })) continue;
      if (!isWorkday(date)) continue;
      const lp = localParts(at(date, 12), tz);
      if (s.cadence !== "daily" && lp.weekday !== s.weekday) continue;
      if (s.cadence === "biweekly") {
        const week = Math.floor((Date.parse(date) - Date.UTC(year, 0, 1)) / (7 * 86_400_000));
        if (week % 2 === 1) continue;
      }
      if (s.cadence === "monthly" && lp.day > 7) continue;
      count++;
      const leave = onLeave(date);
      const cancelled = rand() < 0.04;
      const declined = !cancelled && (leave || rand() < 0.07);
      const start = at(date, s.hour, s.minute ?? 0);
      const end = new Date(Date.parse(start) + s.durationMin * 60_000).toISOString();
      const isOrganiser = s.organiser === "me";
      meetings.push({
        kind: "meeting",
        id: id("evt"),
        iCalUId: `${masterId}-${date}`,
        seriesMasterId: masterId,
        type: "occurrence",
        subject: s.subject,
        start,
        end,
        originalTimeZone: tz,
        isAllDay: false,
        isCancelled: cancelled,
        isOrganizer: isOrganiser,
        responseStatus: isOrganiser ? "organizer" : declined ? "declined" : rand() < 0.1 ? "tentativelyAccepted" : "accepted",
        showAs: "busy",
        organizer: person(s.organiser),
        attendees: [...s.attendees.map((k) => ({ ...person(k), response: "accepted" as const, type: "required" as const })), { ...me, response: "accepted" as const, type: "required" as const }],
        isOnlineMeeting: !!s.online,
        hasTranscript: s.online && rand() < 0.2,
        webLink: link("event", masterId + date),
      });
    }
    return count;
  }
  for (const p of PROJECTS) p.series.forEach(expandSeries);
  ORG_SERIES.forEach(expandSeries);

  // ---------- Leave as all-day events ----------
  for (const r of [LEAVE, LEAVE_2]) {
    meetings.push({
      kind: "meeting",
      id: id("evt"),
      type: "singleInstance",
      subject: "Annual leave",
      start: at(`${year}-${r.from}`, 0),
      end: at(`${year}-${r.to}`, 24),
      isAllDay: true,
      isCancelled: false,
      isOrganizer: true,
      responseStatus: "organizer",
      showAs: "oof",
      attendees: [],
      isOnlineMeeting: false,
    });
  }

  // ---------- Daily background activity ----------
  for (const date of days) {
    const month = Number(date.slice(5, 7)) - 1;
    const work = isWorkday(date);
    const leave = onLeave(date);
    // Bots & newsletters arrive regardless.
    for (let i = 0; i < poisson(work ? 5 : 0.8); i++) {
      const [bot, subject] = pick(BOT_SUBJECTS);
      addMail({ date, hour: 6 + Math.floor(rand() * 14), direction: "received", from: person(bot), to: [me], subject: subject.replace("{n}", String(100 + Math.floor(rand() * 900))), isAutomated: true });
    }
    if (!work) {
      if (rand() < 0.04 * scale) addMail({ date, hour: 20, direction: "sent", from: me, to: [person(pick(["declan", "sarah", "aisling"]))], subject: "Weekend thought", text: "No rush on this — a thought for Monday." });
      continue;
    }
    const load = leave ? 0.08 : 1;
    for (const p of PROJECTS) {
      const w = (p.months[month] ?? 0) * load;
      if (w <= 0) continue;
      const fill = (s: string) => s.replace("{n}", String(1 + Math.floor(rand() * 20))).replace("{t}", String(100 + Math.floor(rand() * 800)));
      for (let i = 0; i < poisson(w * 2.2); i++) {
        const to = pickN(p.team, 1 + Math.floor(rand() * 3)).map(person);
        const subject = (rand() < 0.4 ? "RE: " : "") + fill(pick(p.subjects));
        addMail({ date, hour: workHour(), direction: "sent", from: me, to, cc: rand() < 0.3 ? [person("declan")] : [], subject, text: `Update on ${p.name}: next steps and owners.` });
      }
      for (let i = 0; i < poisson(w * 7.5); i++) {
        const from = person(pick(p.team));
        const subject = (rand() < 0.55 ? "RE: " : "") + fill(pick(p.subjects));
        addMail({ date, hour: workHour(), direction: "received", from, to: [me, ...pickN(p.team, Math.floor(rand() * 3)).map(person)], subject, text: `Notes on ${p.name}.` });
      }
      for (let i = 0; i < poisson(w * 6.5); i++) {
        const group = rand() < 0.6;
        const members = group ? p.team.filter((k) => !byKey.get(k)?.external) : [pick(p.team.filter((k) => !byKey.get(k)?.external))];
        const fromMe = rand() < 0.45;
        addChat({ date, hour: workHour(), topic: p.chatTopic, members, fromKey: fromMe ? "me" : pick(members), text: pick([`${p.code} quick sync?`, `Pushed the ${p.name} changes`, "Looks good to me", "Can you take a look?", `Blocked on ${p.code} env access`, "Thanks!"]) });
      }
      if (p.channel && rand() < w * 0.35) {
        const fromMe = rand() < 0.4;
        const rid = id("chan");
        channelMessages.push({
          kind: "channel",
          id: rid,
          teamName: p.channel.team,
          channelName: p.channel.channel,
          sentAt: at(date, workHour()),
          from: fromMe ? me : person(pick(p.team)),
          isFromMe: fromMe,
          subject: rand() < 0.3 ? `${p.name} weekly update` : undefined,
          text: snippets ? `${p.name}: progress update and risks` : undefined,
          webLink: link("channel", rid),
        });
      }
      if (rand() < w * 0.6) {
        const name = pick(p.files).replace("{n}", String(1 + Math.floor(rand() * 14)));
        touchFile(name, date, p.key, rand() < 0.7);
      }
      if (rand() < w * 0.18) {
        const created = at(date, workHour());
        const done = rand() < 0.75;
        tasks.push({
          kind: "task",
          id: id("task"),
          source: rand() < 0.6 ? "planner" : "todo",
          title: pick(p.tasks),
          createdAt: created,
          completedAt: done ? new Date(Date.parse(created) + (1 + Math.floor(rand() * 10)) * 86_400_000).toISOString() : undefined,
          status: done ? "completed" : "inProgress",
          containerName: p.name,
        });
      }
      // Ad-hoc project meetings (sometimes overlapping, sometimes declined/cancelled).
      for (let i = 0; i < poisson(w * 0.5); i++) {
        const hour = 9 + Math.floor(rand() * 8);
        const start = at(date, hour, rand() < 0.5 ? 0 : 30);
        const dur = pick([30, 30, 45, 60, 60, 90]);
        const organiserMe = rand() < 0.35;
        const status = organiserMe ? "organizer" : rand() < 0.08 ? "declined" : "accepted";
        meetings.push({
          kind: "meeting",
          id: id("evt"),
          type: "singleInstance",
          subject: `${p.name}: ${pick(["working session", "design review", "risk review", "planning", "demo prep", "stakeholder update"])}`,
          start,
          end: new Date(Date.parse(start) + dur * 60_000).toISOString(),
          isAllDay: false,
          isCancelled: rand() < 0.03,
          isOrganizer: organiserMe,
          responseStatus: status,
          showAs: "busy",
          organizer: organiserMe ? me : person(pick(p.team)),
          attendees: [...pickN(p.team, 2 + Math.floor(rand() * 3)).map((k) => ({ ...person(k), response: "accepted" as const, type: "required" as const })), { ...me, response: "accepted" as const, type: "required" as const }],
          isOnlineMeeting: rand() < 0.8,
          webLink: link("event", `adhoc-${seq}`),
        });
      }
    }
    if (leave) continue;
    // General colleague traffic.
    // People first met through the Copilot pilot never appear in general background traffic.
    const colleagues = CAST.filter((m) => m.kind === "person" && !m.external && !NEW_COLLEAGUES.includes(m.key)).map((m) => m.key);
    for (let i = 0; i < poisson(1.2); i++) addMail({ date, hour: workHour(), direction: "sent", from: me, to: [person(pick(colleagues))], subject: pick(GENERAL_SUBJECTS), text: "Quick note." });
    for (let i = 0; i < poisson(6); i++) addMail({ date, hour: workHour(), direction: "received", from: person(pick(colleagues)), to: [me], subject: (rand() < 0.5 ? "RE: " : "") + pick(GENERAL_SUBJECTS), text: "Following up." });
    for (let i = 0; i < poisson(4); i++) {
      const k = pick(colleagues);
      addChat({ date, hour: workHour(), topic: "", members: [k], fromKey: rand() < 0.5 ? "me" : k, text: pick(["Got a minute?", "Thanks for that", "See you at the ARB", "👍", "Sent you the deck"]) });
    }
    if (rand() < 0.15) {
      const hour = 12;
      const start = at(date, hour);
      meetings.push({
        kind: "meeting",
        id: id("evt"),
        type: "singleInstance",
        subject: pick(["Lunch & learn", "Coffee chat", "Interview panel", "Vendor intro call", "Guild brown bag"]),
        start,
        end: new Date(Date.parse(start) + 45 * 60_000).toISOString(),
        isAllDay: false,
        isCancelled: false,
        isOrganizer: false,
        responseStatus: rand() < 0.12 ? "declined" : "accepted",
        showAs: "busy",
        organizer: person(pick(colleagues)),
        attendees: [...pickN(colleagues, 3).map((k) => ({ ...person(k), response: "accepted" as const })), me],
        isOnlineMeeting: true,
      });
    }
    if (rand() < 0.06) {
      const created = at(date, workHour());
      tasks.push({ kind: "task", id: id("task"), source: "todo", title: pick(["Book travel", "Submit expenses", "Read ARB pre-reads", "Update OKRs"]), createdAt: created, completedAt: rand() < 0.8 ? new Date(Date.parse(created) + 86_400_000).toISOString() : undefined, status: "completed", containerName: "Tasks" });
    }
  }

  // ---------- Planted scripted signals ----------
  for (const s of SCRIPTED) {
    const date = `${year}-${s.date}`;
    if (date > endDate) continue;
    const from = person(s.from);
    const to = s.to.map(person);
    if (s.channel === "mail-sent" || s.channel === "mail-received") {
      addMail({ date, hour: s.hour, minute: 5, direction: s.channel === "mail-sent" ? "sent" : "received", from, to, subject: s.subject, text: s.text || undefined, importance: s.importance, isAutomated: from.kind !== "person" });
    } else if (s.channel === "chat") {
      addChat({ date, hour: s.hour, topic: s.subject, members: s.to.filter((k) => k !== "me"), fromKey: s.from, text: s.text });
    } else if (s.channel === "channel") {
      const proj = PROJECTS.find((p) => p.key === s.project);
      const rid = id("chan");
      channelMessages.push({ kind: "channel", id: rid, teamName: proj?.channel?.team ?? "General", channelName: proj?.channel?.channel ?? s.subject, sentAt: at(date, s.hour, 10), from, isFromMe: s.from === "me", text: snippets ? s.text : undefined, webLink: link("channel", rid) });
    }
  }
  // Planted file evidence.
  touchFile("ADR-004 Atlas API gateway.docx", `${year}-02-11`, "atlas", true);
  touchFile("ADR-007 Lakehouse platform.docx", `${year}-03-04`, "dpm", true);
  touchFile("Atlas go-live retrospective.pptx", `${year}-06-20`, "atlas", true);
  touchFile("Sev1 post-incident review - payment gateway.docx", `${year}-08-07`, "atlas", true);
  touchFile("Copilot pilot launch comms.docx", `${year}-11-03`, "copilot", true);

  // Files AI tools wrote into OneDrive, filled the way acquisition fills them: `folder` is the parent
  // path segment, `madeWith` follows from the location and `coworkTask` is the task folder's name.
  // No random draws here, so the rest of the synthetic year is unchanged.
  function addAiFile(def: AiFileDef, madeWith: "copilot-chat" | "cowork", task?: string) {
    const parent = madeWith === "copilot-chat" ? "Microsoft Copilot Chat Files" : `Documents/Cowork/Tasks/${task}${def.sub ? `/${def.sub}` : ""}`;
    const fid = `file-${stableHash(`${parent}/${def.name}`)}`;
    const when = at(`${year}-${def.date}`, def.hour);
    files.set(fid, {
      kind: "file",
      id: fid,
      name: def.name,
      path: `/personal/niamh_kelly/${parent}`,
      createdAt: when,
      modifiedAt: when,
      createdByMe: true,
      lastModifiedByMe: true,
      location: "onedrive",
      webUrl: link("file", fid),
      size: 8_000 + (parseInt(stableHash(fid), 36) % 400_000),
      fromSearch: true,
      folder: parent.split("/").pop(),
      madeWith,
      ...(task ? { coworkTask: task } : {}),
    });
  }
  for (const f of COPILOT_CHAT_FILES) if (`${year}-${f.date}` <= endDate) addAiFile(f, "copilot-chat");
  for (const t of COWORK_TASKS) for (const f of t.files) if (`${year}-${f.date}` <= endDate) addAiFile(f, "cowork", t.task);

  const fileList = [...files.values()].filter((f) => f.modifiedAt >= at(period.start, 0));
  const coverage = buildCoverage({ mail, meetings, chats, channelMessages, files: fileList, tasks, denied, snippets });

  return {
    user: {
      id: "aad-me",
      displayName: ME.name,
      firstName: firstNameOf(ME.name),
      mail: ME.email,
      timeZone: tz,
      locale: "en-IE",
      homeDomains: ["contoso.com"],
    },
    period,
    acquiredAt: at(endDate, 18),
    coverage,
    mail: mail.sort((a, b) => a.sentAt.localeCompare(b.sentAt)),
    meetings: meetings.sort((a, b) => a.start.localeCompare(b.start)),
    chats: chats.sort((a, b) => a.sentAt.localeCompare(b.sentAt)),
    channelMessages: denied.has("teams-channel") ? [] : channelMessages,
    files: denied.has("files") ? [] : fileList,
    tasks: tasks.filter((t) => !(denied.has("planner") && t.source === "planner") && !(denied.has("todo") && t.source === "todo")),
  };
}

function buildCoverage(d: {
  mail: MailRecord[];
  meetings: MeetingRecord[];
  chats: ChatMessageRecord[];
  channelMessages: ChannelMessageRecord[];
  files: FileRecord[];
  tasks: TaskRecord[];
  denied: Set<string>;
  snippets: boolean;
}): SourceCoverage[] {
  const span = (dates: string[]) => {
    const s = [...dates].sort();
    return { earliestRecord: s[0], latestRecord: s[s.length - 1] };
  };
  const sent = d.mail.filter((m) => m.direction === "sent");
  const received = d.mail.filter((m) => m.direction === "received");
  const base = (source: SourceCoverage["source"], records: string[], permissions: string[], extra: Partial<SourceCoverage> = {}): SourceCoverage => ({
    source,
    status: d.denied.has(source) ? "denied" : "complete",
    recordsRetrieved: d.denied.has(source) ? 0 : records.length,
    ...(d.denied.has(source) ? {} : span(records)),
    retentionGapDetected: false,
    permissions,
    exhaustive: true,
    notes: ["Synthetic demo data — no real mailbox was read."],
    ...extra,
  });
  return [
    base("mail-sent", sent.map((m) => m.sentAt), [d.snippets ? "Mail.Read" : "Mail.ReadBasic"]),
    base("mail-received", received.map((m) => m.sentAt), [d.snippets ? "Mail.Read" : "Mail.ReadBasic"], { notes: ["Synthetic demo data — no real mailbox was read.", "Inbox and subfolders; deleted items excluded."] }),
    base("calendar", d.meetings.map((m) => m.start), ["Calendars.Read"]),
    base("teams-chat", d.chats.map((m) => m.sentAt), ["Chat.Read"]),
    base("teams-channel", d.channelMessages.map((m) => m.sentAt), ["ChannelMessage.Read.All"]),
    base("files", d.files.map((f) => f.modifiedAt), ["Files.Read.All", "Sites.Read.All"], {
      // As a real run reports it: search is never exhaustive, which is a known limit, not missing data.
      status: d.denied.has("files") ? "denied" : "complete",
      exhaustive: false,
      notes: [
        "Synthetic demo data — no real files were read.",
        "Documents (Word, Excel, PowerPoint, PDF, OneNote, Loop, Visio) come from Microsoft Search, which is relevance- and security-trimmed, so counts are a lower bound.",
      ],
    }),
    base("planner", d.tasks.filter((t) => t.source === "planner").map((t) => t.createdAt), ["Tasks.Read"]),
    base("todo", d.tasks.filter((t) => t.source === "todo").map((t) => t.createdAt), ["Tasks.Read"]),
    { source: "transcript", status: "not-requested", recordsRetrieved: 0, retentionGapDetected: false, permissions: [], exhaustive: false, notes: ["Transcripts are off by default."] },
  ];
}
