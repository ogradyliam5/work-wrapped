import { clamp01, stableId, type Collaborator, type CollaborationGraph, type Dataset, type Project } from "@workwrapped/schema";
import { groupLabels, labelPropagation, type WeightedEdge } from "./communities";
import { memo, toContext, type AnalysisContext } from "./context";
import { baselineEnd, collectInteractions, conversationKey, countedMeetings, LARGE_CONTEXT, type Interaction } from "./interactions";
import type { AnalyseOptions } from "./options";
import type { PersonRef } from "./people";
import { cleanSubject, titleCase } from "./text";
import { toMs } from "./time";

export interface CollaboratorStats {
  ref: PersonRef;
  direct: Interaction[];
  channels: { mail: number; chat: number; meetings: number; channel: number; files: number };
  firstDirect: number;
  lastDirect: number;
  /** Earliest interaction of any kind in all retained data. */
  firstAny: number;
  months: Set<string>;
  weeks: number[];
  isNew: boolean;
  strength: number;
  longestStreakWeeks: number;
}

function longestRun(sorted: readonly number[]): number {
  let best = 0;
  let run = 0;
  for (let i = 0; i < sorted.length; i++) {
    run = i > 0 && sorted[i]! === sorted[i - 1]! + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

/**
 * Time-distributed collaboration strength in [0,1]. Recency-neutral: no decay, no recency boost.
 * 40% breadth (share of period months active), 25% consistency (active weeks within the person's own
 * span), 15% channel diversity, 20% saturating volume (log-scaled, capped at 100 interactions).
 */
export function collaborationStrength(args: { activeMonths: number; periodMonths: number; activeWeeks: number; spanWeeks: number; channelsUsed: number; interactions: number }): number {
  const breadth = args.periodMonths > 0 ? args.activeMonths / args.periodMonths : 0;
  const consistency = Math.min(1, args.activeWeeks / Math.max(4, args.spanWeeks));
  const diversity = Math.min(1, args.channelsUsed / 3);
  const volume = Math.min(1, Math.log1p(args.interactions) / Math.log1p(100));
  return Math.round(clamp01(0.4 * breadth + 0.25 * consistency + 0.15 * diversity + 0.2 * volume) * 1000) / 1000;
}

/** Aggregated statistics for every person with at least one direct interaction inside the period. */
export function collaboratorStats(ctx: AnalysisContext): CollaboratorStats[] {
  return memo(ctx, "collaboratorStats", () => {
    const interactions = collectInteractions(ctx);
    const firstAny = new Map<string, number>();
    const direct = new Map<string, Interaction[]>();
    for (const it of interactions) {
      if (!firstAny.has(it.key)) firstAny.set(it.key, it.ms);
      if (it.direct && it.inPeriod) {
        let l = direct.get(it.key);
        if (!l) direct.set(it.key, (l = []));
        l.push(it);
      }
    }
    const newCutoff = Math.max(baselineEnd(ctx), ctx.startMs);
    const out: CollaboratorStats[] = [];
    for (const [key, list] of direct) {
      const ref = ctx.people.get(key)!;
      const channels = { mail: 0, chat: 0, meetings: 0, channel: 0, files: 0 };
      const months = new Set<string>();
      const weekSet = new Set<number>();
      for (const it of list) {
        channels[it.channel]++;
        months.add(ctx.clock.monthKey(it.ms));
        weekSet.add(ctx.clock.weekIndex(it.ms));
      }
      const weeks = [...weekSet].sort((a, b) => a - b);
      const firstDirect = list[0]!.ms;
      const lastDirect = list[list.length - 1]!.ms;
      const fa = firstAny.get(key) ?? firstDirect;
      const spanWeeks = ctx.clock.weekIndex(lastDirect) - ctx.clock.weekIndex(firstDirect) + 1;
      out.push({
        ref,
        direct: list,
        channels,
        firstDirect,
        lastDirect,
        firstAny: fa,
        months,
        weeks,
        isNew: fa >= newCutoff && firstDirect >= ctx.startMs,
        strength: collaborationStrength({
          activeMonths: months.size,
          periodMonths: ctx.months.length,
          activeWeeks: weeks.length,
          spanWeeks,
          channelsUsed: [channels.mail, channels.chat, channels.meetings, channels.channel].filter((n) => n > 0).length,
          interactions: list.length,
        }),
        longestStreakWeeks: longestRun(weeks),
      });
    }
    out.sort((a, b) => b.strength - a.strength || a.ref.name.localeCompare(b.ref.name) || a.ref.key.localeCompare(b.ref.key));
    return out;
  });
}

/** Frequent = direct interaction in at least half of the period's months (minimum 2). */
export function isFrequent(ctx: AnalysisContext, s: CollaboratorStats): boolean {
  return s.months.size >= Math.max(2, Math.ceil(ctx.months.length / 2));
}

export interface CollaborationResult {
  collaborators: Collaborator[];
  graph: CollaborationGraph;
}

export interface CollaborationInput {
  projects?: readonly Project[];
  /** recordId -> projectId */
  assignment?: ReadonlyMap<string, string>;
}

interface Ctx {
  id: string;
  label?: string;
  members: Set<string>;
  projects: Map<string, number>;
}

/** Build collaborators, co-participation edges and communities. */
export function buildCollaboration(input: Dataset | AnalysisContext, extra: CollaborationInput = {}, options?: AnalyseOptions): CollaborationResult {
  const ctx = toContext(input, options);
  const stats = collaboratorStats(ctx);
  const assignment = extra.assignment ?? new Map<string, string>();
  const projectById = new Map((extra.projects ?? []).map((p) => [p.id, p] as const));
  const nodeKeys = new Set(stats.map((s) => s.ref.key));

  // Person -> project participation (any in-period interaction on records assigned to a project).
  const perPersonProject = new Map<string, Map<string, number>>();
  for (const it of collectInteractions(ctx)) {
    if (!it.inPeriod || !nodeKeys.has(it.key)) continue;
    const pid = assignment.get(it.recordId);
    if (!pid) continue;
    let m = perPersonProject.get(it.key);
    if (!m) perPersonProject.set(it.key, (m = new Map()));
    m.set(pid, (m.get(pid) ?? 0) + 1);
  }
  const projectsOf = (key: string): string[] => {
    const m = perPersonProject.get(key);
    if (!m) return [];
    const total = [...m.values()].reduce((s, n) => s + n, 0);
    return [...m.entries()]
      .filter(([, n]) => n >= 3 && n >= 0.15 * total)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([pid]) => pid);
  };

  // ---- Co-participation contexts ----
  const contexts = new Map<string, Ctx>();
  const addCtx = (id: string, label: string | undefined, members: Iterable<PersonRef>, recordId: string) => {
    let c = contexts.get(id);
    if (!c) contexts.set(id, (c = { id, label, members: new Set(), projects: new Map() }));
    for (const r of members) if (nodeKeys.has(r.key)) c.members.add(r.key);
    const pid = assignment.get(recordId);
    if (pid) c.projects.set(pid, (c.projects.get(pid) ?? 0) + 1);
  };
  for (const m of ctx.records.mail) {
    const from = ctx.people.resolve(m.from);
    if (from.nonPerson || m.isAutomated) continue;
    const rec = [...m.to, ...m.cc].map((p) => ctx.people.resolve(p));
    if (rec.length > LARGE_CONTEXT || rec.some((r) => r.isGroup)) continue;
    addCtx(`mail:${conversationKey(m)}`, cleanSubject(m.subject), [from, ...rec], m.id);
  }
  for (const m of countedMeetings(ctx)) {
    const atts = m.attendees.filter((a) => a.type !== "resource" && a.response !== "declined").map((a) => ctx.people.resolve(a));
    if (atts.length > LARGE_CONTEXT || atts.some((r) => r.isGroup)) continue;
    addCtx(`mtg:${m.seriesMasterId ?? m.id}`, m.subject, atts, m.id);
  }
  const chatMembers = new Map<string, { label?: string; refs: Map<string, PersonRef>; recordIds: string[] }>();
  for (const c of ctx.records.chats) {
    let g = chatMembers.get(c.chatId);
    if (!g) chatMembers.set(c.chatId, (g = { label: c.topic, refs: new Map(), recordIds: [] }));
    for (const p of [...(c.members ?? []), c.from]) {
      const r = ctx.people.resolve(p);
      g.refs.set(r.key, r);
    }
    g.recordIds.push(c.id);
  }
  for (const [chatId, g] of chatMembers) {
    if (g.refs.size > LARGE_CONTEXT + 1) continue;
    for (const rid of g.recordIds) addCtx(`chat:${chatId}`, g.label, g.refs.values(), rid);
  }

  const pairW = new Map<string, number>();
  for (const c of contexts.values()) {
    const mem = [...c.members].sort();
    if (mem.length < 2) continue;
    for (let i = 0; i < mem.length; i++)
      for (let j = i + 1; j < mem.length; j++) {
        const k = `${mem[i]}\u0000${mem[j]}`;
        pairW.set(k, (pairW.get(k) ?? 0) + 1);
      }
  }
  const idOf = new Map(stats.map((s) => [s.ref.key, s.ref.id] as const));
  let raw: Array<{ a: string; b: string; w: number }> = [];
  for (const [k, w] of pairW) {
    if (w < 2) continue;
    const [a, b] = k.split("\u0000") as [string, string];
    raw.push({ a, b, w });
  }
  // Keep each node's 8 strongest edges (bounded, readable network).
  const perNode = new Map<string, Array<{ a: string; b: string; w: number }>>();
  for (const e of raw) for (const n of [e.a, e.b]) {
    let l = perNode.get(n);
    if (!l) perNode.set(n, (l = []));
    l.push(e);
  }
  const keep = new Set<{ a: string; b: string; w: number }>();
  for (const l of perNode.values()) {
    l.sort((x, y) => y.w - x.w || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
    for (const e of l.slice(0, 8)) keep.add(e);
  }
  raw = raw.filter((e) => keep.has(e)).sort((x, y) => y.w - x.w || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  const maxW = raw.reduce((m, e) => Math.max(m, e.w), 1);
  const edges: WeightedEdge[] = raw.map((e) => ({ source: idOf.get(e.a)!, target: idOf.get(e.b)!, weight: Math.round((e.w / maxW) * 1000) / 1000 }));

  // ---- Communities ----
  const labels = labelPropagation(
    stats.map((s) => s.ref.id),
    edges,
  );
  const groups = groupLabels(labels).filter((g) => g.length >= 2);
  const keyOfId = new Map(stats.map((s) => [s.ref.id, s.ref.key] as const));
  const primaryProject = new Map<string, string | undefined>();
  for (const s of stats) primaryProject.set(s.ref.id, projectsOf(s.ref.key)[0]);
  const communities: CollaborationGraph["communities"] = [];
  const communityOf = new Map<string, string>();
  const usedLabels = new Map<string, number>();
  for (const members of groups) {
    const id = stableId("com", members[0]!);
    const counts = new Map<string, number>();
    for (const m of members) {
      const p = primaryProject.get(m);
      if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    let label: string | undefined;
    if (top && top[1] >= 0.4 * members.length) label = projectById.get(top[0])?.name;
    if (!label) {
      const memberKeys = new Set(members.map((m) => keyOfId.get(m)!));
      const labelCounts = new Map<string, number>();
      for (const c of contexts.values()) {
        if (!c.label) continue;
        let inside = 0;
        for (const k of c.members) if (memberKeys.has(k)) inside++;
        if (inside >= 2) labelCounts.set(c.label, (labelCounts.get(c.label) ?? 0) + inside);
      }
      const best = [...labelCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      label = best ? titleCase(cleanSubject(best[0])) : "Wider network";
    }
    const n = (usedLabels.get(label) ?? 0) + 1;
    usedLabels.set(label, n);
    if (n > 1) label = `${label} (${n})`;
    communities.push({ id, label, memberIds: members });
    for (const m of members) communityOf.set(m, id);
  }

  const collaborators: Collaborator[] = stats.map((s) => ({
    id: s.ref.id,
    displayName: s.ref.name,
    email: s.ref.email,
    isExternal: s.ref.isExternal,
    firstInteraction: new Date(s.firstDirect).toISOString(),
    lastInteraction: new Date(s.lastDirect).toISOString(),
    directInteractions: s.direct.length,
    channels: { ...s.channels },
    activeMonths: s.months.size,
    spanDays: Math.round((s.lastDirect - s.firstDirect) / 86_400_000),
    strength: s.strength,
    isNew: s.isNew,
    communityId: communityOf.get(s.ref.id),
    projectIds: projectsOf(s.ref.key),
  }));

  return { collaborators, graph: { edges, communities } };
}

/** First direct-interaction month of a collaborator (YYYY-MM) in the user's zone. */
export function firstMonthOf(ctx: AnalysisContext, c: Collaborator): string {
  return ctx.clock.monthKey(toMs(c.firstInteraction));
}
