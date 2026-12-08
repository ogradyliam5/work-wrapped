import {
  MONTH_NAMES,
  stableId,
  type Assertion,
  type ConfidenceState,
  type ContributionLevel,
  type Dataset,
  type Evidence,
  type EventCandidate,
  type EventType,
  type Project,
  type Quantity,
  type SourceType,
} from "@workwrapped/schema";
import { memo, toContext, type AnalysisContext } from "../context";
import { evidenceFromRecord, recordIndex, recordMs, sourceTypeOf, type AnyRecord } from "../evidence";
import { countedMeetings } from "../interactions";
import type { AnalyseOptions } from "../options";
import { cleanSubject, contentTokens, escapeRegExp, jaccard, normaliseSubject, splitSentences, truncate } from "../text";
import { DAY_MS } from "../time";
import { assessAssertion, isMessageProposal, NON_COMPLETED_PRECEDENCE } from "./assertion";
import { extractQuantities, quantitativeScore } from "./quantities";
import {
  ARTEFACT_DONE,
  AUTOMATED_ALLOWED,
  FAMILY,
  MILESTONE_WEIGHT,
  RULES,
  TRIGGER_PREFILTER,
  TYPE_LABEL,
  TYPE_PRIORITY,
  type EventFamily,
} from "./rules";

interface Occurrence {
  type: EventType;
  weight: number;
  assertion: Assertion;
  sentence: string;
  signal: string;
  inSubject: boolean;
}

/** A single record that looks like it describes an event. */
export interface RecordCandidate {
  record: AnyRecord;
  ms: number;
  sourceType: SourceType;
  type: EventType;
  family: EventFamily;
  typeScores: Map<EventType, number>;
  score: number;
  assertion: Assertion;
  occurrences: Occurrence[];
  contribution: ContributionLevel;
  creditSentence?: string;
  quantities: Quantity[];
  outcomeSentence?: string;
  projectId?: string;
  tokens: Set<string>;
  conversation?: { key: string; strong: boolean };
  senderKey: string;
  participants: Set<string>;
  excerpt?: string;
  subjectTitle?: string;
  isArtefact: boolean;
  directToMe: boolean;
  specific: boolean;
  highImportance: boolean;
}

export interface ExtractionResult {
  events: EventCandidate[];
  evidence: Evidence[];
}

export interface ExtractInput {
  /** recordId -> projectId from project discovery. */
  assignment?: ReadonlyMap<string, string>;
  projects?: readonly Project[];
}

const CONTRIB_RANK: Record<ContributionLevel, number> = { led: 5, contributed: 4, participated: 3, unknown: 2, mentioned: 1 };
const ROLE_TYPES = new Set<EventType>(["new-responsibility", "promotion"]);
const GROWTH_TYPES = new Set<EventType>(["certification", "training", "promotion", "new-responsibility"]);

const LEAD_SELF =
  /\b(?:i|i've|i have) (?:led|coordinated|drove|ran|managed|owned|wrote|designed|identified|architected|built|delivered|organi[sz]ed|spearheaded|headed|championed|initiated|drafted|authored|resolved|diagnosed|negotiated|presented|implemented)\b/i;
const LEAD_CREDIT = /\b(?:for leading|work leading|for driving|for coordinating|for spearheading|for heading|for owning|led by|your leadership|thanks? to your leadership)\b/i;
const CREDIT = /\b(?:thank(?:s| you)|congratulations|congrats|kudos|great (?:work|job|catch|effort)|well done|shout[- ]?out|decisive|brilliant|fantastic|excellent|outstanding|impressive|nominated)\b/i;
const YOU = /\b(?:you|your|you've|you're)\b/i;
const SPECIFIC = /\b[A-Z]{2,}-\d+\b|['"‘“][^'"’”]{3,}['"’”]|\b\d{1,2}:\d{2}\b/;

function bestType(scores: Map<EventType, number>): [EventType, number] | undefined {
  let best: [EventType, number] | undefined;
  for (const t of TYPE_PRIORITY) {
    const s = scores.get(t) ?? 0;
    if (s > 0 && (!best || s > best[1] + 1e-9)) best = [t, s];
  }
  return best;
}

function combineAssertion(occs: readonly Occurrence[]): Assertion {
  const w = new Map<Assertion, number>();
  for (const o of occs) if (o.assertion !== "unknown") w.set(o.assertion, (w.get(o.assertion) ?? 0) + o.weight * (o.inSubject ? 1.5 : 1));
  if (w.size === 0) return "unknown";
  const completed = w.get("completed") ?? 0;
  let nonCompleted = 0;
  for (const a of NON_COMPLETED_PRECEDENCE) nonCompleted += w.get(a) ?? 0;
  if (completed > nonCompleted) return "completed";
  for (const a of NON_COMPLETED_PRECEDENCE) if ((w.get(a) ?? 0) > 0) return a;
  return "completed";
}

function dateLabel(ctx: AnalysisContext, ms: number): string {
  const p = ctx.clock.parts(ms);
  return `${p.day} ${MONTH_NAMES[p.month - 1]}`;
}

/** Scan one record. Returns undefined when it does not describe a candidate event. */
export function scanRecord(ctx: AnalysisContext, record: AnyRecord, assignment?: ReadonlyMap<string, string>): RecordCandidate | undefined {
  const { people } = ctx;
  let subject: string | undefined;
  let body: string | undefined;
  let isArtefact = false;
  let senderKey = "me";
  let fromMe = false;
  let automated = false;
  let broadcast = false;
  let addressedToMe = false;
  let recipientCount = 0;
  const participants = new Set<string>();
  let conversation: RecordCandidate["conversation"];
  let directToMe = false;

  switch (record.kind) {
    case "mail": {
      const from = people.resolve(record.from);
      fromMe = from.isMe || record.direction === "sent";
      automated = !fromMe && ((from.nonPerson && !from.isGroup) || (!!record.isAutomated && !from.isGroup));
      senderKey = from.key;
      const rec = [...record.to, ...record.cc].map((p) => people.resolve(p));
      recipientCount = rec.length;
      const onTo = record.to.some((p) => people.isMe(p));
      addressedToMe = onTo || record.cc.some((p) => people.isMe(p));
      broadcast = !fromMe && (from.isGroup || !addressedToMe || recipientCount > 15 || rec.some((r) => r.isGroup));
      directToMe = fromMe || (onTo && recipientCount <= 6 && !broadcast);
      for (const r of [from, ...rec]) if (people.isCollaboratorCandidate(r)) participants.add(r.key);
      subject = cleanSubject(record.subject);
      body = ctx.snippets ? record.bodyPreview : undefined;
      conversation = { key: `mail:${record.conversationId ?? normaliseSubject(record.subject)}`, strong: true };
      break;
    }
    case "chat": {
      if (record.messageType === "systemEventMessage") return undefined;
      const from = people.resolve(record.from);
      fromMe = record.isFromMe || from.isMe;
      senderKey = from.key;
      for (const p of [record.from, ...(record.members ?? [])]) {
        const r = people.resolve(p);
        if (people.isCollaboratorCandidate(r)) participants.add(r.key);
      }
      recipientCount = (record.members?.length ?? 2) - 1;
      addressedToMe = true;
      directToMe = record.chatType === "oneOnOne" || recipientCount <= 7;
      body = ctx.snippets ? record.text : undefined;
      conversation = { key: `chat:${record.chatId}`, strong: false };
      break;
    }
    case "channel": {
      const from = people.resolve(record.from);
      fromMe = record.isFromMe || from.isMe;
      senderKey = from.key;
      if (people.isCollaboratorCandidate(from)) participants.add(from.key);
      addressedToMe = true;
      subject = record.subject;
      body = ctx.snippets ? record.text : undefined;
      conversation = { key: `chn:${record.replyToId ?? record.id}`, strong: true };
      break;
    }
    case "file": {
      subject = record.name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
      isArtefact = true;
      fromMe = record.createdByMe || record.lastModifiedByMe;
      directToMe = fromMe;
      break;
    }
    case "meeting": {
      if (!ARTEFACT_DONE.test(record.subject)) return undefined;
      subject = record.subject;
      isArtefact = true;
      fromMe = record.isOrganizer;
      for (const a of record.attendees) {
        const r = people.resolve(a);
        if (people.isCollaboratorCandidate(r)) participants.add(r.key);
      }
      break;
    }
    default:
      return undefined;
  }
  const all = `${subject ?? ""}\n${body ?? ""}`;
  if (!TRIGGER_PREFILTER.test(all)) return undefined;
  if (ctx.isExcludedContent(all)) return undefined;

  const artefactDone = isArtefact && ARTEFACT_DONE.test(subject ?? "");
  const messageProposal = isMessageProposal(body ?? subject ?? "");
  const cache = memo(ctx, "occurrenceCache", () => new Map<string, Occurrence[]>());
  const cacheKey = `${artefactDone ? 1 : 0}|${subject ?? ""}\u0000${body ?? ""}`;
  const cached = cache.get(cacheKey);
  const occurrences: Occurrence[] = cached ?? [];
  const scan = (text: string, inSubject: boolean) => {
    for (const sentence of inSubject ? [text] : splitSentences(text)) {
      for (const rule of RULES) {
        if (rule.subjectOnly && !inSubject) continue;
        rule.re.lastIndex = 0;
        for (const m of sentence.matchAll(rule.re)) {
          const assertion = assessAssertion(sentence, m.index!, m.index! + m[0].length, {
            tense: rule.tense,
            messageProposal,
            artefactDone: artefactDone && inSubject,
            allowAnnouncement: ROLE_TYPES.has(rule.type),
            awardLike: rule.type === "recognition" || rule.type === "promotion",
          });
          occurrences.push({ type: rule.type, weight: rule.weight, assertion, sentence, signal: m[0].toLowerCase(), inSubject });
        }
      }
    }
  };
  if (!cached) {
    if (subject) scan(subject, true);
    if (body) scan(body, false);
    cache.set(cacheKey, occurrences);
  }
  if (occurrences.length === 0) return undefined;

  const scores = new Map<EventType, number>();
  for (const o of occurrences) scores.set(o.type, (scores.get(o.type) ?? 0) + o.weight * (o.inSubject ? 1.5 : 1));
  const sender = senderKey !== "me" ? people.get(senderKey) : undefined;
  if (sender?.isExternal && !fromMe && ((scores.get("recognition") ?? 0) > 0 || (scores.get("quantified-improvement") ?? 0) > 0))
    scores.set("customer-feedback", (scores.get("customer-feedback") ?? 0) + 2);
  if (automated) for (const t of [...scores.keys()]) if (!AUTOMATED_ALLOWED.has(t)) scores.delete(t);
  const best = bestType(scores);
  if (!best || best[1] < ctx.options.thresholds.eventMinScore) return undefined;
  const [type, score] = best;
  const typeOccs = occurrences.filter((o) => o.type === type);
  let assertion = combineAssertion(typeOccs);
  if (assertion === "unknown" && artefactDone) assertion = "completed";

  // Contribution.
  const text = all;
  const first = escapeRegExp(ctx.user.firstName);
  const full = escapeRegExp(ctx.user.displayName);
  const nameRe = new RegExp(`\\b(?:${first}|${full})\\b`, "i");
  const nameLead = new RegExp(`\\b(?:${first}|${full})\\b[^.]{0,20}?\\b(?:will lead|led|leads|is leading|drove|coordinated|has been appointed|was appointed|will head|will own|will run)\\b`, "i");
  const nameMentioned = nameRe.test(text);
  let contribution: ContributionLevel;
  let creditSentence: string | undefined;
  const sentenceWith = (re: RegExp) => (body ? splitSentences(body).find((s) => re.test(s)) : undefined);
  if (record.kind === "file") contribution = fromMe ? "contributed" : "participated";
  else if (record.kind === "meeting") contribution = fromMe ? "contributed" : "participated";
  else if (fromMe) {
    contribution = LEAD_SELF.test(text) ? "led" : "contributed";
    creditSentence = sentenceWith(LEAD_SELF);
  } else if (automated) contribution = GROWTH_TYPES.has(type) && addressedToMe && recipientCount <= 1 ? "led" : "mentioned";
  else if ((LEAD_CREDIT.test(text) && (nameMentioned || addressedToMe)) || nameLead.test(text)) {
    contribution = "led";
    creditSentence = sentenceWith(LEAD_CREDIT) ?? sentenceWith(nameLead);
  } else if (CREDIT.test(text) && nameMentioned) {
    contribution = "contributed";
    creditSentence = sentenceWith(nameRe);
  } else if (!broadcast && CREDIT.test(text) && YOU.test(text) && addressedToMe && recipientCount <= 15) {
    contribution = "contributed";
    creditSentence = sentenceWith(YOU);
  } else if (broadcast) contribution = "mentioned";
  else contribution = addressedToMe ? "participated" : "mentioned";

  const quantities = extractQuantities(text);
  const outcomeSentence = quantities.length && body ? splitSentences(body).find((s) => extractQuantities(s).length > 0) : undefined;
  const excerptOcc = [...typeOccs].sort((a, b) => Number(a.inSubject) - Number(b.inSubject) || b.weight - a.weight)[0];
  const tokenSource = subject ?? body ?? "";
  const exclude = new Set([...ctx.people.nameTokens, ...ctx.orgTokens]);
  return {
    record,
    ms: recordMs(ctx, record),
    sourceType: sourceTypeOf(record),
    type,
    family: FAMILY[type],
    typeScores: scores,
    score,
    assertion,
    occurrences,
    contribution,
    creditSentence,
    quantities,
    outcomeSentence,
    projectId: assignment?.get(record.id),
    tokens: new Set(contentTokens(normaliseSubject(tokenSource), exclude)),
    conversation,
    senderKey,
    participants,
    excerpt: excerptOcc && !excerptOcc.inSubject ? excerptOcc.sentence : undefined,
    subjectTitle: record.kind === "mail" || (record.kind === "channel" && record.subject) ? subject : undefined,
    isArtefact,
    directToMe,
    specific: quantities.length > 0 || SPECIFIC.test(text),
    highImportance: record.kind === "mail" && record.importance === "high",
  };
}

class UF {
  private p: number[];
  constructor(n: number) {
    this.p = Array.from({ length: n }, (_, i) => i);
  }
  find(i: number): number {
    while (this.p[i] !== i) i = this.p[i] = this.p[this.p[i]!]!;
    return i;
  }
  union(a: number, b: number) {
    const x = this.find(a);
    const y = this.find(b);
    if (x !== y) this.p[Math.max(x, y)] = Math.min(x, y);
  }
}

/** Should two record candidates describe the same achievement? */
export function sameAchievement(ctx: AnalysisContext, a: RecordCandidate, b: RecordCandidate): boolean {
  const T = ctx.options.thresholds;
  const [early, late] = a.ms <= b.ms ? [a, b] : [b, a];
  const days = (late.ms - early.ms) / DAY_MS;
  const sameProject = !!a.projectId && a.projectId === b.projectId;
  const tokenSim = jaccard(a.tokens, b.tokens);
  const sameFamily = a.family === b.family;
  if (a.assertion !== b.assertion) {
    // An undated-status artefact (file/meeting) can support a completed event of the same family.
    const [art, ev] = a.isArtefact && a.assertion === "unknown" ? [a, b] : b.isArtefact && b.assertion === "unknown" ? [b, a] : [undefined, undefined];
    if (!art || !ev || ev.assertion !== "completed" || ev.isArtefact || !sameFamily) return false;
    const offset = (art.ms - ev.ms) / DAY_MS;
    return offset >= -T.eventMergeDays && offset <= T.artefactWindowDays && (sameProject || tokenSim >= 0.3);
  }
  if (a.isArtefact && b.isArtefact) return sameFamily && sameProject && tokenSim >= 0.3 && days <= T.eventMergeDays;
  if (a.isArtefact || b.isArtefact) {
    const art = a.isArtefact ? a : b;
    const ev = a.isArtefact ? b : a;
    const offset = (art.ms - ev.ms) / DAY_MS;
    return sameFamily && offset >= -T.eventMergeDays && offset <= T.artefactWindowDays && (sameProject || tokenSim >= 0.3);
  }
  if (a.conversation && b.conversation && a.conversation.key === b.conversation.key) {
    if (a.conversation.strong && days <= 2 * T.eventMergeDays) return true;
    if (!a.conversation.strong && (sameFamily || a.family === "recognition" || b.family === "recognition") && days <= 3) return true;
  }
  if (sameFamily) {
    if (tokenSim >= 0.3 && days <= T.eventMergeDays) return true;
    if (sameProject && days <= 3) return true;
    if ((!a.projectId || !b.projectId) && days <= 2) {
      for (const p of a.participants) if (b.participants.has(p)) return true;
    }
  }
  if ((a.family === "recognition" || b.family === "recognition" || a.family === "outcome" || b.family === "outcome") && sameProject && days <= 3) {
    // Thanks/feedback about a milestone a day later describe the same achievement.
    const other = a.family === "recognition" || a.family === "outcome" ? b : a;
    return other.family !== "recognition" && other.family !== "outcome" ? days <= 2 : false;
  }
  return false;
}

/** Rule-based extraction of event candidates with assertion, contribution, quantities and evidence. */
export function extractEvents(input: Dataset | AnalysisContext, extra: ExtractInput = {}, options?: AnalyseOptions): ExtractionResult {
  const ctx = toContext(input, options);
  return memo(ctx, "events", () => runExtraction(ctx, extra));
}

function runExtraction(ctx: AnalysisContext, extra: ExtractInput): ExtractionResult {
  const assignment = extra.assignment;
  const projectName = new Map((extra.projects ?? []).map((p) => [p.id, p.name] as const));
  const counted = new Set(countedMeetings(ctx).map((m) => m.id));
  const cands: RecordCandidate[] = [];
  for (const r of recordIndex(ctx).values()) {
    if (r.kind === "task") continue;
    if (r.kind === "meeting" && !counted.has(r.id)) continue;
    const c = scanRecord(ctx, r, assignment);
    if (c) cands.push(c);
  }
  cands.sort((a, b) => a.ms - b.ms || a.record.id.localeCompare(b.record.id));

  const uf = new UF(cands.length);
  const maxGap = Math.max(2 * ctx.options.thresholds.eventMergeDays, ctx.options.thresholds.artefactWindowDays) * DAY_MS;
  for (let i = 0; i < cands.length; i++)
    for (let j = i + 1; j < cands.length && cands[j]!.ms - cands[i]!.ms <= maxGap; j++) if (sameAchievement(ctx, cands[i]!, cands[j]!)) uf.union(i, j);
  const clusters = new Map<number, RecordCandidate[]>();
  cands.forEach((c, i) => {
    const r = uf.find(i);
    let l = clusters.get(r);
    if (!l) clusters.set(r, (l = []));
    l.push(c);
  });

  const events: EventCandidate[] = [];
  const evidenceById = new Map<string, Evidence>();
  for (const members of clusters.values()) {
    const core = members.filter((m) => !m.isArtefact || m.assertion === "completed");
    const main = core.length ? core : members;
    const assertion: Assertion = main.some((m) => !m.isArtefact) ? main.find((m) => !m.isArtefact)!.assertion : main[0]!.assertion;
    const typeScores = new Map<EventType, number>();
    for (const m of main) for (const [t, s] of m.typeScores) typeScores.set(t, (typeScores.get(t) ?? 0) + s);
    const type = bestType(typeScores)?.[0] ?? main[0]!.type;
    const primary = [...main].sort(
      (a, b) =>
        Number(a.isArtefact) - Number(b.isArtefact) ||
        (b.typeScores.get(type) ?? 0) - (a.typeScores.get(type) ?? 0) ||
        Number(!!b.subjectTitle) - Number(!!a.subjectTitle) ||
        a.ms - b.ms ||
        a.record.id.localeCompare(b.record.id),
    )[0]!;
    const dated = main.filter((m) => !m.isArtefact);
    let startMs = Number.POSITIVE_INFINITY;
    let endMs = Number.NEGATIVE_INFINITY;
    for (const m of dated.length ? dated : main) {
      if (m.ms < startMs) startMs = m.ms;
      if (m.ms > endMs) endMs = m.ms;
    }
    // Project: weighted majority.
    const pw = new Map<string, number>();
    for (const m of members) if (m.projectId) pw.set(m.projectId, (pw.get(m.projectId) ?? 0) + (m.typeScores.get(type) ?? m.score) + (m.isArtefact ? 0 : 1));
    const projectId = [...pw.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    const pname = projectId ? projectName.get(projectId) : undefined;
    const contribution = members.reduce<ContributionLevel>((best, m) => (CONTRIB_RANK[m.contribution] > CONTRIB_RANK[best] ? m.contribution : best), "unknown");
    const contribution2: ContributionLevel = members.every((m) => m.contribution === "mentioned") ? "mentioned" : contribution;
    const quantities: Quantity[] = [];
    const qSeen = new Set<string>();
    for (const m of members) for (const q of m.quantities) if (!qSeen.has(q.text.toLowerCase())) {
      qSeen.add(q.text.toLowerCase());
      quantities.push(q);
    }

    // Evidence.
    const evidenceIds: string[] = [];
    for (const m of [...members].sort((a, b) => a.ms - b.ms || a.record.id.localeCompare(b.record.id))) {
      const ev = evidenceFromRecord(ctx, m.record, m.excerpt);
      if (!evidenceById.has(ev.id)) evidenceById.set(ev.id, ev);
      if (!evidenceIds.includes(ev.id)) evidenceIds.push(ev.id);
    }
    const completedMembers = main.filter((m) => m.assertion === "completed");
    const corroborating = assertion === "completed" ? completedMembers : main;
    const sourceTypes = [...new Set(members.map((m) => m.sourceType))].sort();
    const corrSources = new Set(corroborating.map((m) => m.sourceType)).size;
    const senders = new Set(corroborating.map((m) => (m.record.kind === "file" ? "me" : m.senderKey))).size;
    const supportArtefacts = members.filter((m) => m.isArtefact && m.assertion !== "completed").length;
    const specific = members.some((m) => m.specific);
    const direct = members.some((m) => m.directToMe);

    // Confidence (separate from importance).
    let confidence: ConfidenceState;
    const uncertainties: string[] = [];
    if (assertion === "completed") {
      const points = 0.4 + 0.2 * Math.min(1, corrSources - 1) + 0.2 * Math.min(1, senders - 1) + (specific ? 0.1 : 0) + (direct ? 0.1 : 0) + Math.min(0.1, 0.05 * supportArtefacts);
      confidence = points >= 0.75 ? "confirmed" : points >= 0.5 ? "likely" : "possible";
      if (corroborating.length === 1) uncertainties.push("Based on a single message or item.");
      // A single, uncorroborated item that never states your role is not enough to call it yours.
      if (corrSources < 2 && senders < 2 && (contribution2 === "participated" || contribution2 === "unknown") && confidence !== "possible") {
        confidence = "possible";
        uncertainties.push("Your role is not stated and no second source corroborates it.");
      }
    } else if (assertion === "negated") {
      confidence = "contradicted";
      uncertainties.push("The statement says this did not happen (or was postponed).");
    } else if (assertion === "unknown") {
      confidence = corrSources >= 2 || senders >= 2 ? "possible" : "unverified";
      uncertainties.push(
        members.some((m) => m.occurrences.some((o) => /nominat|shortlist|finalist/.test(o.sentence.toLowerCase())))
          ? "A nomination or shortlisting only; the outcome is not yet known."
          : "No statement that this was completed was found.",
      );
    } else {
      confidence = "unverified";
      uncertainties.push(`The statement is ${assertion === "planned" ? "a plan or future intention" : assertion === "proposed" ? "a proposal or question" : "tentative"}, not a completed outcome.`);
    }
    if (contribution2 === "mentioned") {
      confidence = confidence === "contradicted" ? confidence : "unverified";
      uncertainties.push("Received as a broadcast or distribution-list message; no personal involvement was found.");
    } else if (contribution2 === "participated") uncertainties.push("Your role is inferred from being a recipient or participant.");
    if (!ctx.snippets) uncertainties.push("Message content was not read (metadata-only); the assessment uses titles only.");
    const verification = assertion === "completed" && (corrSources >= 2 || senders >= 2) ? "corroborated" : "unverified";

    // Intrinsic scores (project relevance, uniqueness and total are set by rankEvents).
    const milestone = Math.min(1, MILESTONE_WEIGHT[type] + (members.some((m) => m.highImportance) ? 0.05 : 0));
    const contributionScore = { led: 1, contributed: 0.7, participated: 0.4, unknown: 0.3, mentioned: 0.1 }[contribution2];
    const corroboration = Math.min(1, 0.25 + 0.3 * Math.min(1, (corrSources - 1) / 2) + 0.3 * Math.min(1, (senders - 1) / 2) + 0.15 * Math.min(1, (members.length - 1) / 3));
    const round = (x: number) => Math.round(x * 1000) / 1000;

    const title = truncate(
      primary.subjectTitle ?? main.find((m) => m.subjectTitle)?.subjectTitle ?? (primary.isArtefact ? primary.record.kind === "file" ? primary.record.name.replace(/\.[A-Za-z0-9]{1,5}$/, "") : (primary.record as { subject: string }).subject : `${TYPE_LABEL[type]}${pname ? `: ${pname}` : ""}`),
      140,
    );
    const sourceLabel = sourceTypes.map((s) => SOURCE_LABEL[s]).join(", ");
    const description = truncate(
      `${TYPE_LABEL[type]}${pname ? ` in ${pname}` : ""} on ${dateLabel(ctx, startMs)}, supported by ${members.length} ${members.length === 1 ? "item" : "items"} (${sourceLabel}).${primary.excerpt ? ` “${truncate(primary.excerpt, 240)}”` : ""}`,
      1200,
    );
    const clusterKey = stableId("ck", FAMILY[type], projectId ?? "-", ctx.clock.dateKey(startMs), primary.record.id);
    const signals = [...new Set(members.flatMap((m) => m.occurrences.filter((o) => o.type === type || o.assertion !== "unknown").map((o) => o.signal)))].slice(0, 8);
    const creditSentence = members.map((m) => m.creditSentence).find(Boolean);
    const outcome = members.map((m) => m.outcomeSentence).find(Boolean);
    const event: EventCandidate = {
      id: stableId("evt", clusterKey),
      date: new Date(startMs).toISOString(),
      month: ctx.clock.monthKey(startMs),
      projectId,
      type,
      title,
      description,
      assertion,
      contribution: contribution2,
      quantities,
      evidenceIds,
      sourceTypes,
      scores: {
        milestone: round(milestone),
        contribution: contributionScore,
        corroboration: round(corroboration),
        projectRelevance: 0,
        quantitative: round(quantitativeScore(quantities)),
        uniqueness: 0,
        total: 0,
      },
      importance: 0,
      confidence,
      verification,
      provider: "analytics",
      provenance: "heuristic",
      uncertainties,
      reviewState: "pending",
      clusterKey,
      researchCandidate: false,
      signals,
    };
    if (endMs - startMs >= DAY_MS) event.dateEnd = new Date(endMs).toISOString();
    if (creditSentence && ctx.snippets) event.personalContribution = truncate(creditSentence, 600);
    if (outcome && ctx.snippets) event.documentedOutcome = truncate(outcome, 600);
    if (quantities.length && FAMILY[type] === "outcome") event.businessImpact = truncate(quantities.map((q) => q.text).join("; "), 600);
    else if (quantities.some((q) => /^(?:EUR|USD|GBP)/.test(q.unit))) event.businessImpact = truncate(quantities.filter((q) => /^(?:EUR|USD|GBP)/.test(q.unit)).map((q) => q.text).join("; "), 600);
    events.push(event);
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return { events, evidence: [...evidenceById.values()] };
}

export const SOURCE_LABEL: Record<SourceType, string> = {
  "mail-sent": "sent email",
  "mail-received": "received email",
  calendar: "calendar",
  "teams-chat": "Teams chat",
  "teams-channel": "Teams channel",
  files: "files",
  planner: "Planner",
  todo: "To Do",
  transcript: "transcripts",
};
