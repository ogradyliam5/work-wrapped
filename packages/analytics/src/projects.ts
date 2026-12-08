import { appendAll, clamp01, stableId, type Dataset, type Evidence, type Project } from "@workwrapped/schema";
import { memo, toContext, type AnalysisContext } from "./context";
import { evidenceFromRecord, recordIndex, recordMs, type AnyRecord } from "./evidence";
import { countedMeetings } from "./interactions";
import type { AnalyseOptions } from "./options";
import { addInto, contributions, cosine, documentFrequencies, idf, tfidfVector, type SparseVector } from "./tfidf";
import { cleanSubject, contentTokens, escapeRegExp, extractCodes, foldDiacritics, jaccard, normaliseSubject, rawTokens, STOP_WORDS, titleCase } from "./text";

export type SignalKind = "mail" | "meeting" | "chat" | "channel" | "file" | "task";

/** One "document" for clustering: a thread, meeting series/subject, group chat, channel, file or plan. */
export interface ProjectDoc {
  key: string;
  kind: SignalKind;
  isSeries: boolean;
  /** Capped term weights from titles only (metadata, never bodies). */
  tf: Map<string, number>;
  /** Anchor keys (lower case): project codes, explicit names, user aliases. */
  anchors: Set<string>;
  codeLabels: Map<string, string>;
  explicitNames: Map<string, number>;
  /** Container names (site, plan, team, channel, chat topic, series) with naming weight. */
  containers: Map<string, number>;
  /** Cleaned titles (for n-gram naming). */
  titles: Set<string>;
  recordIds: string[];
  participants: Set<string>;
  months: Set<string>;
  conversationIds: Set<string>;
  rawTickets: Set<string>;
  rawCodes: Set<string>;
  /** Codes written as [TAG] (explicit project tags). */
  bracketCodes: Set<string>;
  /** Anchor keys that come from project codes (used for the code-conflict rule). */
  codeAnchors: Set<string>;
  /** Set when this document is a Cowork task: a piece of work the user named themselves. */
  coworkTask?: string;
}

interface Group {
  id: number;
  docs: ProjectDoc[];
  centroid: SparseVector;
  participants: Set<string>;
  months: Set<string>;
  anchors: Set<string>;
  codes: Set<string>;
  forcedName?: string;
  forcedId?: string;
}

export interface ProjectDiscovery {
  projects: Project[];
  /** recordId -> projectId (records of hidden projects stay assigned; merged sources map to their target). */
  assignment: Map<string, string>;
  /** Representative evidence referenced by `Project.evidenceIds`. */
  evidence: Evidence[];
  /** Clustering documents (for explainability and themes). */
  docs: ProjectDoc[];
}

const CONTAINER_WEIGHT = { site: 3, plan: 3, cowork: 3, team: 2, channel: 1, topic: 1, series: 1, folder: 1 } as const;
const GENERIC_CONTAINER = new Set(["general", "tasks", "tasks (default)", "flagged email", "flagged emails", "shared documents", "documents", "my day"]);
/** Folder names that say nothing about the work: OneDrive/SharePoint defaults and AI tools' own roots. */
const GENERIC_FOLDER = new Set([
  "documents",
  "desktop",
  "attachments",
  "pictures",
  "recordings",
  "apps",
  "microsoft copilot chat files",
  "shared",
  "shared documents",
  "general",
  "tasks",
  "cowork",
  "root",
]);

/** The file's parent folder when it says something about the work, else undefined. */
export function meaningfulFolder(folder: string | undefined): string | undefined {
  const f = folder?.trim();
  return f && !GENERIC_FOLDER.has(f.toLowerCase()) ? f : undefined;
}
const TRAILING_GENERIC =
  /\s+(?:core team|working group|team|squad|crew|panel|group|weekly|daily|sync|stand-?up|catch-?up|steering|meeting|channel|chat|core|review|board)$/i;

function cleanContainer(name: string): string {
  let s = cleanSubject(name).replace(/[–—:|]+.*$/, "").trim();
  for (let i = 0; i < 3; i++) s = s.replace(TRAILING_GENERIC, "").trim();
  return s;
}

function addTerms(tf: Map<string, number>, tokens: readonly string[], weight: number) {
  for (const t of new Set(tokens)) tf.set(t, Math.min(1, (tf.get(t) ?? 0) + weight));
}

function newDoc(key: string, kind: SignalKind, isSeries = false): ProjectDoc {
  return {
    key,
    kind,
    isSeries,
    tf: new Map(),
    anchors: new Set(),
    codeLabels: new Map(),
    explicitNames: new Map(),
    containers: new Map(),
    titles: new Set(),
    recordIds: [],
    participants: new Set(),
    months: new Set(),
    conversationIds: new Set(),
    rawTickets: new Set(),
    rawCodes: new Set(),
    bracketCodes: new Set(),
    codeAnchors: new Set(),
  };
}

/** Build clustering documents from in-period records (metadata only). */
export function buildProjectDocs(ctx: AnalysisContext): ProjectDoc[] {
  return memo(ctx, "projectDocs", () => {
    const exclude = new Set([...ctx.people.nameTokens, ...ctx.orgTokens]);
    const docs = new Map<string, ProjectDoc>();
    const tokensOf = (s: string) => contentTokens(s, exclude);
    const get = (key: string, kind: SignalKind, isSeries = false) => {
      let d = docs.get(key);
      if (!d) docs.set(key, (d = newDoc(key, kind, isSeries)));
      return d;
    };
    // Titles repeat across a thread; analyse each distinct title once.
    const titleInfo = new Map<string, { codes: ReturnType<typeof extractCodes>; brackets: string[]; terms: string[] }>();
    const analyseTitle = (title: string) => {
      let info = titleInfo.get(title);
      if (!info) {
        const codes = extractCodes(title);
        const brackets = [...foldDiacritics(title).matchAll(/\[([A-Za-z][A-Za-z0-9_-]{1,11})\]/g)].map((m) => m[1]!.toUpperCase());
        const terms = [...tokensOf(normaliseSubject(title)), ...codes.codes.map((x) => x.toLowerCase()), ...codes.explicitNames.map((x) => x.key)];
        info = { codes, brackets, terms };
        titleInfo.set(title, info);
      }
      return info;
    };
    const absorbed = new Map<ProjectDoc, Set<string>>();
    const absorbTitle = (d: ProjectDoc, title: string, weight = 1) => {
      let seen = absorbed.get(d);
      if (!seen) absorbed.set(d, (seen = new Set()));
      const k = `${weight}|${title}`;
      if (seen.has(k)) return;
      seen.add(k);
      const { codes: c, brackets, terms } = analyseTitle(title);
      for (const b of brackets) d.bracketCodes.add(b);
      for (const code of c.codes) d.rawCodes.add(code);
      for (const t of c.tickets) d.rawTickets.add(t);
      for (const e of c.explicitNames) d.explicitNames.set(e.name, (d.explicitNames.get(e.name) ?? 0) + 1);
      addTerms(d.tf, terms, weight);
    };
    const addContainer = (d: ProjectDoc, name: string | undefined, w: number) => {
      if (!name) return;
      const cleaned = cleanContainer(name);
      if (!cleaned || GENERIC_CONTAINER.has(cleaned.toLowerCase())) return;
      d.containers.set(cleaned, (d.containers.get(cleaned) ?? 0) + w);
    };
    const touch = (d: ProjectDoc, r: AnyRecord, participants: Iterable<string>) => {
      d.recordIds.push(r.id);
      d.months.add(ctx.clock.monthKey(recordMs(ctx, r)));
      for (const p of participants) d.participants.add(p);
    };
    const personKeys = (ps: Iterable<{ name: string; email?: string; id?: string; kind?: string; isMe?: boolean }>) => {
      const out: string[] = [];
      for (const p of ps) {
        const r = ctx.people.resolve(p as never);
        if (ctx.people.isCollaboratorCandidate(r)) out.push(r.key);
      }
      return out;
    };

    for (const m of ctx.records.mail) {
      const from = ctx.people.resolve(m.from);
      if (from.nonPerson || m.isAutomated) continue;
      if (ctx.isExcludedContent(m.subject) || ctx.isExcludedContent(ctx.snippets ? m.bodyPreview : undefined)) continue;
      const norm = normaliseSubject(m.subject);
      const codes = extractCodes(m.subject);
      const tokens = tokensOf(norm);
      if (tokens.length === 0 && codes.codes.length === 0 && codes.explicitNames.length === 0) continue;
      const key = `mail:${[...codes.codes].sort().join(",")}|${tokens.join(" ")}`;
      const d = get(key, "mail");
      absorbTitle(d, m.subject);
      d.titles.add(cleanSubject(m.subject));
      if (m.conversationId) d.conversationIds.add(m.conversationId);
      touch(d, m, personKeys([m.from, ...m.to, ...m.cc]));
    }
    for (const m of countedMeetings(ctx)) {
      if (ctx.isExcludedContent(m.subject)) continue;
      const tokens = tokensOf(normaliseSubject(m.subject));
      const codes = extractCodes(m.subject);
      if (tokens.length === 0 && codes.codes.length === 0 && codes.explicitNames.length === 0) continue;
      const series = !!m.seriesMasterId;
      const key = series ? `mtg:s:${m.seriesMasterId}` : `mtg:${tokens.join(" ")}|${codes.codes.sort().join(",")}`;
      const d = get(key, "meeting", series);
      absorbTitle(d, m.subject);
      d.titles.add(cleanSubject(m.subject));
      if (series) addContainer(d, m.subject, CONTAINER_WEIGHT.series);
      const atts = m.attendees.filter((a) => a.type !== "resource" && a.response !== "declined");
      touch(d, m, personKeys(m.organizer ? [...atts, m.organizer] : atts));
    }
    for (const c of ctx.records.chats) {
      if (c.chatType === "oneOnOne" || !c.topic) continue;
      if (ctx.isExcludedContent(c.topic)) continue;
      const d = get(`chat:${c.chatId}`, "chat");
      if (d.recordIds.length === 0) {
        absorbTitle(d, c.topic);
        d.titles.add(c.topic);
        addContainer(d, c.topic, CONTAINER_WEIGHT.topic);
      }
      touch(d, c, personKeys([c.from, ...(c.members ?? [])]));
    }
    for (const c of ctx.records.channel) {
      const d = get(`chn:${c.teamName}/${c.channelName}`, "channel");
      if (d.recordIds.length === 0) {
        absorbTitle(d, c.teamName);
        if (c.channelName.toLowerCase() !== "general") absorbTitle(d, c.channelName);
        addContainer(d, c.teamName, CONTAINER_WEIGHT.team);
        addContainer(d, c.channelName, CONTAINER_WEIGHT.channel);
        d.titles.add(`${c.teamName} ${c.channelName}`);
      }
      if (c.subject && !ctx.isExcludedContent(c.subject)) absorbTitle(d, c.subject, 0.5);
      touch(d, c, personKeys([c.from]));
    }
    for (const f of ctx.records.files) {
      if (ctx.isExcludedContent(f.name)) continue;
      const base = f.name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
      // A Cowork task folder is a strong container, like a Planner plan: all of its files are one
      // document, and the task name (the user's own label for the work) supplies the title terms.
      const task = f.coworkTask?.trim();
      if (task) {
        if (ctx.isExcludedContent(task)) continue;
        const d = get(`file:cowork:${task.toLowerCase()}`, "file");
        if (d.recordIds.length === 0) {
          d.coworkTask = task;
          absorbTitle(d, task);
          addContainer(d, task, CONTAINER_WEIGHT.cowork);
          d.titles.add(task);
        }
        absorbTitle(d, base, 0.5);
        touch(d, f, []);
        continue;
      }
      // Everything else (Copilot Chat output included) stays one document per file, titled by its name.
      const tokens = tokensOf(normaliseSubject(base));
      const siteSeg = /\/(?:sites|teams)\/([^/]+)/i.exec(f.path)?.[1];
      const d = get(`file:${f.siteName ?? siteSeg ?? ""}|${tokens.join(" ")}|${f.id}`, "file");
      absorbTitle(d, base);
      d.titles.add(base);
      if (f.siteName) {
        absorbTitle(d, f.siteName);
        addContainer(d, f.siteName, CONTAINER_WEIGHT.site);
      }
      if (siteSeg) addTerms(d.tf, tokensOf(decodeURIComponent(siteSeg)), 1);
      // The parent folder is a weaker container ("Board pack", "Q3 forecast"); generic folders say nothing.
      const folder = meaningfulFolder(f.folder);
      if (folder && !ctx.isExcludedContent(folder)) {
        absorbTitle(d, folder, 0.5);
        addContainer(d, folder, CONTAINER_WEIGHT.folder);
      }
      touch(d, f, []);
    }
    for (const t of ctx.records.tasks) {
      const container = t.containerName?.trim();
      if (!container || GENERIC_CONTAINER.has(container.toLowerCase())) continue;
      if (ctx.isExcludedContent(t.title) || ctx.isExcludedContent(container)) continue;
      const d = get(`task:${container.toLowerCase()}`, "task");
      if (d.recordIds.length === 0) {
        absorbTitle(d, container);
        addContainer(d, container, CONTAINER_WEIGHT.plan);
        d.titles.add(container);
      }
      absorbTitle(d, t.title, 0.5);
      touch(d, t, []);
    }
    return [...docs.values()].filter((d) => d.tf.size > 0 || d.rawCodes.size > 0 || d.explicitNames.size > 0);
  });
}

class UnionFind {
  private parent: number[];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]!]!;
      i = this.parent[i]!;
    }
    return i;
  }
  union(a: number, b: number) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

/** Resolve codes and ticket prefixes into anchor keys on every document. */
function resolveAnchors(ctx: AnalysisContext, docs: ProjectDoc[]) {
  const codeDocs = new Map<string, number>();
  const bracket = new Set<string>();
  // A code counts once per document, whether it appears as a code, a [TAG] or a ticket prefix.
  for (const d of docs) for (const c of new Set([...d.rawCodes, ...d.rawTickets])) codeDocs.set(c, (codeDocs.get(c) ?? 0) + 1);
  for (const d of docs) for (const c of d.bracketCodes) bracket.add(c);
  const n = docs.length;
  const rawCodeSet = new Set(docs.flatMap((d) => [...d.rawCodes]));
  const established = new Set(
    [...codeDocs.entries()].filter(([c, k]) => rawCodeSet.has(c) && (k >= 2 || bracket.has(c)) && (n < 20 || k <= 0.5 * n)).map(([c]) => c),
  );
  const ticketDocs = new Map<string, number>();
  for (const d of docs) for (const t of d.rawTickets) ticketDocs.set(t, (ticketDocs.get(t) ?? 0) + 1);
  const ticketTarget = new Map<string, string>();
  for (const [t, k] of ticketDocs) {
    if (established.has(t)) ticketTarget.set(t, t);
    else {
      const matches = [...established].filter((c) => t.length >= 3 && c.startsWith(t));
      if (matches.length === 1) ticketTarget.set(t, matches[0]!);
      else if (k >= 2) ticketTarget.set(t, t);
    }
  }
  const aliases = ctx.prefs.projectAliases.map((a) => ({
    re: new RegExp(`\\b(?:${escapeRegExp(foldDiacritics(a.alias))}|${escapeRegExp(foldDiacritics(a.project))})\\b`, "i"),
    key: `alias:${foldDiacritics(a.project).toLowerCase()}`,
    project: a.project,
  }));
  // A code that abbreviates exactly one explicit project name (same initial, letters in order, e.g.
  // PHX -> "Project Phoenix") shares that name's anchor.
  const nameKey = (name: string) => foldDiacritics(name.split(/\s+/).slice(1).join(" ")).toLowerCase().replace(/[^a-z0-9]/g, "");
  const nameKeys = new Set(docs.flatMap((d) => [...d.explicitNames.keys()].map(nameKey)).filter(Boolean));
  const abbreviates = (code: string, key: string) => {
    const c = code.toLowerCase();
    if (c === key) return true;
    if (c.length < 3 || key.length <= c.length || c[0] !== key[0]) return false;
    let i = 0;
    for (const ch of key) if (ch === c[i]) i++;
    return i === c.length;
  };
  const codeKey = new Map<string, string>();
  for (const c of established) {
    const hits = [...nameKeys].filter((k) => abbreviates(c, k));
    codeKey.set(c, hits.length === 1 ? hits[0]! : c.toLowerCase());
  }
  const addCode = (d: ProjectDoc, c: string) => {
    const key = codeKey.get(c) ?? c.toLowerCase();
    d.anchors.add(key);
    d.codeAnchors.add(key);
    d.codeLabels.set(key, c);
  };
  for (const d of docs) {
    for (const c of d.rawCodes) if (established.has(c)) addCode(d, c);
    for (const t of d.rawTickets) {
      const target = ticketTarget.get(t);
      if (target) {
        if (!codeKey.has(target)) codeKey.set(target, target.toLowerCase());
        addCode(d, target);
      }
    }
    for (const name of d.explicitNames.keys()) {
      const key = nameKey(name);
      if (key) d.anchors.add(key);
    }
    if (aliases.length) {
      const text = foldDiacritics([...d.titles, ...d.containers.keys()].join(" \n "));
      for (const a of aliases) if (a.re.test(text)) d.anchors.add(a.key);
    }
  }
}

function overlapRatio(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / Math.min(a.size, b.size);
}

/** Similarity used for agglomerative merging; null when the pair may not be merged. */
function linkScore(ctx: AnalysisContext, a: Group, b: Group): number | null {
  const T = ctx.options.thresholds;
  if (a.codes.size && b.codes.size) {
    let shared = false;
    for (const x of a.codes) if (b.codes.has(x)) shared = true;
    if (!shared) return null; // two differently-coded projects never merge
  }
  if (a.centroid.size === 0 || b.centroid.size === 0) return null;
  const cos = cosine(a.centroid, b.centroid);
  if (cos < T.clusterLink) return null;
  const contrib = contributions(a.centroid, b.centroid);
  // A text-only merge needs at least two shared terms. A single shared term (however high the cosine,
  // e.g. a one-word meeting title) is only enough when participants support it.
  const strongText = contrib.filter(([, c]) => c >= 0.15 * cos).length >= 2 || (contrib.length >= 2 && cos >= T.clusterStrong);
  // Participant overlap is required for support; temporal overlap only modulates it.
  const support = jaccard(a.participants, b.participants) * (0.5 + 0.5 * overlapRatio(a.months, b.months));
  if (!(strongText || support >= T.clusterSupport)) return null;
  return cos * (1 + 0.25 * support);
}

function mergeGroups(into: Group, from: Group) {
  appendAll(into.docs, from.docs);
  addInto(into.centroid, from.centroid);
  for (const p of from.participants) into.participants.add(p);
  for (const m of from.months) into.months.add(m);
  for (const x of from.anchors) into.anchors.add(x);
  for (const x of from.codes) into.codes.add(x);
}

/** Agglomerative clustering with centroid linkage and a cached best-pair per row. */
function agglomerate(ctx: AnalysisContext, groups: Group[]): Group[] {
  const g = groups.length;
  const active = new Array<boolean>(g).fill(true);
  const score = new Float64Array(g * g).fill(-1);
  const at = (i: number, j: number) => score[i * g + j]!;
  const set = (i: number, j: number, s: number) => {
    score[i * g + j] = s;
    score[j * g + i] = s;
  };
  for (let i = 0; i < g; i++) for (let j = i + 1; j < g; j++) set(i, j, linkScore(ctx, groups[i]!, groups[j]!) ?? -1);
  const bestJ = new Int32Array(g).fill(-1);
  const bestS = new Float64Array(g).fill(-1);
  const refresh = (i: number) => {
    let bj = -1;
    let bs = -1;
    for (let j = 0; j < g; j++) {
      if (j === i || !active[j]) continue;
      const s = at(i, j);
      if (s > bs + 1e-12) {
        bs = s;
        bj = j;
      }
    }
    bestJ[i] = bj;
    bestS[i] = bs;
  };
  for (let i = 0; i < g; i++) refresh(i);
  for (;;) {
    let bi = -1;
    let bs = -1;
    for (let i = 0; i < g; i++) if (active[i] && bestS[i]! > bs + 1e-12) {
      bs = bestS[i]!;
      bi = i;
    }
    if (bi < 0 || bs < 0) break;
    const bj = bestJ[bi]!;
    const [keep, drop] = bi < bj ? [bi, bj] : [bj, bi];
    mergeGroups(groups[keep]!, groups[drop]!);
    active[drop] = false;
    for (let k = 0; k < g; k++) if (k !== keep && active[k]) set(keep, k, linkScore(ctx, groups[keep]!, groups[k]!) ?? -1);
    refresh(keep);
    for (let k = 0; k < g; k++) {
      if (!active[k] || k === keep) continue;
      if (bestJ[k] === keep || bestJ[k] === drop) refresh(k);
      else if (at(k, keep) > bestS[k]! + 1e-12) {
        bestS[k] = at(k, keep);
        bestJ[k] = keep;
      }
    }
  }
  return groups.filter((_, i) => active[i]);
}

interface Cluster {
  docs: ProjectDoc[];
  anchors: Set<string>;
  centroid: SparseVector;
  participants: Set<string>;
  forcedName?: string;
  forcedId?: string;
}

function keywordsOf(cluster: Cluster, df: Map<string, number>, n: number, limit = 8): string[] {
  const w = new Map<string, number>();
  for (const d of cluster.docs) for (const [t, x] of d.tf) w.set(t, (w.get(t) ?? 0) + x);
  return [...w.entries()]
    .map(([t, x]) => [t, x * idf(df.get(t) ?? 1, n)] as const)
    .filter(([t]) => !STOP_WORDS.has(t))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([t]) => t);
}

function nameCluster(ctx: AnalysisContext, c: Cluster, df: Map<string, number>, n: number): { name: string; aliases: string[] } {
  if (c.forcedName) return { name: c.forcedName, aliases: [] };
  const alias = [...c.anchors].filter((a) => a.startsWith("alias:")).sort()[0];
  const aliasProject = alias ? ctx.prefs.projectAliases.find((p) => `alias:${foldDiacritics(p.project).toLowerCase()}` === alias)?.project : undefined;
  const containers = new Map<string, { w: number; forms: Map<string, number> }>();
  for (const d of c.docs)
    for (const [name, w] of d.containers) {
      const k = name.toLowerCase();
      let e = containers.get(k);
      if (!e) containers.set(k, (e = { w: 0, forms: new Map() }));
      e.w += w;
      e.forms.set(name, (e.forms.get(name) ?? 0) + w);
    }
  const display = (forms: Map<string, number>) => [...forms.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
  const containerRanked = [...containers.entries()].sort((a, b) => b[1].w - a[1].w || a[0].localeCompare(b[0]));
  const aliases = containerRanked.slice(0, 6).map(([, e]) => titleCase(display(e.forms)));
  if (aliasProject) return { name: aliasProject, aliases };

  const explicit = new Map<string, number>();
  for (const d of c.docs) for (const [nm, k] of d.explicitNames) explicit.set(nm, (explicit.get(nm) ?? 0) + k);
  const bestExplicit = [...explicit.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (bestExplicit) return { name: titleCase(bestExplicit[0]), aliases };

  const keywords = new Set([...keywordsOf(c, df, n, 6), ...[...c.anchors].filter((a) => !a.startsWith("alias:"))]);
  for (const [, e] of containerRanked) {
    const nm = display(e.forms);
    if (rawTokens(nm).some((t) => keywords.has(t))) return { name: /[a-z]/.test(nm) ? titleCase(nm) : nm, aliases };
  }

  // Most distinctive n-gram of title tokens.
  const grams = new Map<string, { docs: number; text: string; len: number }>();
  for (const d of c.docs) {
    const seen = new Set<string>();
    for (const title of d.titles) {
      const toks = contentTokens(normaliseSubject(title), new Set([...ctx.people.nameTokens, ...ctx.orgTokens]));
      for (const len of [3, 2]) for (let i = 0; i + len <= toks.length; i++) {
        const g = toks.slice(i, i + len).join(" ");
        if (seen.has(g)) continue;
        seen.add(g);
        const e = grams.get(g) ?? { docs: 0, text: g, len };
        e.docs++;
        grams.set(g, e);
      }
    }
  }
  const ranked = [...grams.values()].filter((g) => g.docs >= 2).sort((a, b) => b.docs - a.docs || b.len - a.len || a.text.localeCompare(b.text));
  const topBigram = ranked.find((g) => g.len === 2);
  const topTrigram = ranked.find((g) => g.len === 3);
  const gram = topTrigram && topBigram && topTrigram.docs >= 0.6 * topBigram.docs ? topTrigram : topBigram ?? topTrigram;
  if (gram) return { name: titleCase(gram.text), aliases };
  const code = [...c.anchors].sort()[0];
  if (code) return { name: c.docs.find((d) => d.codeLabels.has(code))?.codeLabels.get(code) ?? code.toUpperCase(), aliases };
  const kw = keywordsOf(c, df, n, 1)[0];
  return { name: kw ? titleCase(kw) : "Workstream", aliases };
}

function matches(ref: string, p: { id: string; name: string }): boolean {
  return ref === p.id || ref.toLowerCase() === p.name.toLowerCase();
}

/**
 * Discover projects from metadata without embeddings: documents -> code/alias/conversation unions ->
 * TF-IDF centroid agglomerative clustering (participant overlap only ever supports a text link) ->
 * qualification -> deterministic naming -> record assignment.
 */
export function discoverProjects(input: Dataset | AnalysisContext, options?: AnalyseOptions): ProjectDiscovery {
  const ctx = toContext(input, options);
  return memo(ctx, "projects", () => runDiscovery(ctx));
}

function runDiscovery(ctx: AnalysisContext): ProjectDiscovery {
  const T = ctx.options.thresholds;
  const docs = buildProjectDocs(ctx);
  resolveAnchors(ctx, docs);
  const { df, n } = documentFrequencies(docs.map((d) => d.tf));
  const vectors = docs.map((d) => tfidfVector(d.tf, df, n, (t) => (df.get(t) ?? 0) >= 2));

  // Must-link unions: shared anchors, shared conversation ids.
  const uf = new UnionFind(docs.length);
  const firstByKey = new Map<string, number>();
  docs.forEach((d, i) => {
    for (const k of [...[...d.anchors].map((a) => `a:${a}`), ...[...d.conversationIds].map((c) => `c:${c}`)]) {
      const j = firstByKey.get(k);
      if (j === undefined) firstByKey.set(k, i);
      else uf.union(i, j);
    }
  });
  const byRoot = new Map<number, Group>();
  docs.forEach((d, i) => {
    const r = uf.find(i);
    let g = byRoot.get(r);
    if (!g) byRoot.set(r, (g = { id: r, docs: [], centroid: new Map(), participants: new Set(), months: new Set(), anchors: new Set(), codes: new Set() }));
    g.docs.push(d);
    addInto(g.centroid, vectors[i]!);
    for (const p of d.participants) g.participants.add(p);
    for (const m of d.months) g.months.add(m);
    for (const a of d.anchors) g.anchors.add(a);
    for (const a of d.codeAnchors) g.codes.add(a);
  });
  const activityOf = (g: Group) => g.docs.reduce((s, d) => s + d.recordIds.length, 0);
  const allGroups = [...byRoot.values()].sort((a, b) => activityOf(b) - activityOf(a) || a.id - b.id);
  const MAX_GROUPS = 800;
  const head = allGroups.slice(0, MAX_GROUPS);
  const tail = allGroups.slice(MAX_GROUPS);
  const clustered = agglomerate(ctx, head);
  for (const g of tail) {
    let best: Group | undefined;
    let bs = -1;
    for (const c of clustered) {
      const s = linkScore(ctx, c, g);
      if (s !== null && s > bs) {
        bs = s;
        best = c;
      }
    }
    if (best) mergeGroups(best, g);
    else clustered.push(g);
  }

  // Qualification.
  const qualifies = (g: Group) => {
    const recs = new Set(g.docs.flatMap((d) => d.recordIds));
    const kinds = new Set(g.docs.map((d) => d.kind));
    // A Cowork task is work the user named themselves, so it can stand as a project alone
    // (still subject to the activity and two-week rules), just as an explicit project code can.
    const hasAnchor = [...g.anchors].length > 0 || g.docs.some((d) => d.coworkTask);
    const weeks = new Set<number>();
    const idx = recordIndex(ctx);
    for (const id of recs) {
      const r = idx.get(id);
      if (r) weeks.add(ctx.clock.weekIndex(recordMs(ctx, r)));
    }
    return (
      recs.size >= T.projectMinActivity &&
      weeks.size >= 2 &&
      (g.participants.size >= 2 || hasAnchor) &&
      (hasAnchor || (g.docs.length >= 2 && kinds.size >= 2) || g.docs.length >= 3)
    );
  };
  let clusters: Cluster[] = clustered
    .filter(qualifies)
    .sort((a, b) => activityOf(b) - activityOf(a) || a.id - b.id)
    .slice(0, T.maxProjects)
    .map((g) => ({ docs: g.docs, anchors: g.anchors, centroid: g.centroid, participants: g.participants }));

  // Names (needed to apply overrides by name).
  const named = () => clusters.map((c) => ({ c, ...nameCluster(ctx, c, df, n) }));
  const idFor = (c: Cluster, name: string) => c.forcedId ?? stableId("prj", [...c.anchors].filter((a) => !a.startsWith("alias:")).sort()[0] ?? name.toLowerCase());

  // Overrides: splits then merges.
  const ov = ctx.options.projectOverrides;
  for (const split of ov.splits ?? []) {
    const current = named();
    const src = current.find((x) => matches(split.from, { id: idFor(x.c, x.name), name: x.name }));
    if (!src) continue;
    const kws = split.keywords.map((k) => foldDiacritics(k).toLowerCase());
    const hit = (d: ProjectDoc) => kws.some((k) => [...d.titles, ...d.tf.keys()].some((t) => foldDiacritics(t).toLowerCase().includes(k)));
    const moved = src.c.docs.filter(hit);
    if (moved.length === 0 || moved.length === src.c.docs.length) continue;
    src.c.docs = src.c.docs.filter((d) => !hit(d));
    clusters.push({ docs: moved, anchors: new Set(), centroid: new Map(), participants: new Set(), forcedName: split.name, forcedId: stableId("prj", "split", split.name.toLowerCase()) });
  }
  for (const merge of ov.merges ?? []) {
    const current = named();
    const target = current.find((x) => matches(merge.into, { id: idFor(x.c, x.name), name: x.name }));
    if (!target) continue;
    target.c.forcedId = idFor(target.c, target.name);
    target.c.forcedName = target.c.forcedName ?? target.name;
    for (const ref of merge.from) {
      const src = current.find((x) => x !== target && matches(ref, { id: idFor(x.c, x.name), name: x.name }));
      if (!src || !clusters.includes(src.c)) continue;
      appendAll(target.c.docs, src.c.docs);
      for (const a of src.c.anchors) target.c.anchors.add(a);
      clusters = clusters.filter((c) => c !== src.c);
    }
  }

  // Record assignment: documents first, then an exclusive-anchor classifier for the rest.
  const finalNames = named();
  const assignment = new Map<string, string>();
  const projectOfDoc = new Map<ProjectDoc, string>();
  const ids: string[] = [];
  const usedIds = new Set<string>();
  for (const x of finalNames) {
    let id = idFor(x.c, x.name);
    while (usedIds.has(id)) id = stableId("prj", id, "dup");
    usedIds.add(id);
    ids.push(id);
    for (const d of x.c.docs) {
      projectOfDoc.set(d, id);
      for (const r of d.recordIds) if (!assignment.has(r)) assignment.set(r, id);
    }
  }
  const dfIn = new Map<string, Map<string, number>>();
  for (const d of docs) {
    const pid = projectOfDoc.get(d);
    if (!pid) continue;
    let m = dfIn.get(pid);
    if (!m) dfIn.set(pid, (m = new Map()));
    for (const t of d.tf.keys()) m.set(t, (m.get(t) ?? 0) + 1);
  }
  const anchorTerms = new Map<string, Map<string, number>>();
  finalNames.forEach((x, i) => {
    const pid = ids[i]!;
    const m = new Map<string, number>();
    for (const [t, k] of dfIn.get(pid) ?? []) if (k >= 2 && k / (df.get(t) ?? k) >= 0.75) m.set(t, 1);
    for (const a of x.c.anchors) if (!a.startsWith("alias:")) m.set(a, 2);
    anchorTerms.set(pid, m);
  });
  const exclude = new Set([...ctx.people.nameTokens, ...ctx.orgTokens]);
  const classify = (text: string): string | undefined => {
    const toks = new Set(contentTokens(text, exclude));
    for (const c of extractCodes(text).codes) toks.add(c.toLowerCase());
    let best: string | undefined;
    let bs = 0;
    let second = 0;
    for (const pid of ids) {
      let s = 0;
      for (const [t, w] of anchorTerms.get(pid)!) if (toks.has(t)) s += w;
      if (s > bs) {
        second = bs;
        bs = s;
        best = pid;
      } else if (s > second) second = s;
    }
    return bs >= 1 && bs > second ? best : undefined;
  };
  for (const r of recordIndex(ctx).values()) {
    if (assignment.has(r.id)) continue;
    let text: string | undefined;
    if (r.kind === "mail") {
      const from = ctx.people.resolve(r.from);
      if (from.nonPerson || r.isAutomated) continue;
      text = `${r.subject}\n${ctx.snippets ? r.bodyPreview ?? "" : ""}`;
    } else if (r.kind === "chat") text = `${r.topic ?? ""}\n${ctx.snippets ? r.text ?? "" : ""}`;
    else if (r.kind === "channel") text = `${r.subject ?? ""}\n${ctx.snippets ? r.text ?? "" : ""}`;
    else if (r.kind === "task") text = `${r.containerName ?? ""} ${r.title}`;
    else if (r.kind === "file") text = `${r.siteName ?? ""} ${r.coworkTask ?? ""} ${meaningfulFolder(r.folder) ?? ""} ${r.name}`;
    else if (r.kind === "meeting") text = r.subject;
    if (!text || ctx.isExcludedContent(text)) continue;
    const pid = classify(text);
    if (pid) assignment.set(r.id, pid);
  }

  // Build projects.
  const idx = recordIndex(ctx);
  const perProject = new Map<string, AnyRecord[]>();
  for (const [rid, pid] of assignment) {
    const r = idx.get(rid);
    if (!r) continue;
    let l = perProject.get(pid);
    if (!l) perProject.set(pid, (l = []));
    l.push(r);
  }
  const totalAssigned = [...perProject.values()].reduce((s, l) => s + l.length, 0) || 1;
  const maxActivity = Math.max(1, ...[...perProject.values()].map((l) => l.length));
  const evidence: Evidence[] = [];
  const projects: Project[] = finalNames.map((x, i) => {
    const id = ids[i]!;
    const recs = (perProject.get(id) ?? []).slice().sort((a, b) => recordMs(ctx, a) - recordMs(ctx, b) || a.id.localeCompare(b.id));
    const activityByMonth: Record<string, number> = {};
    for (const r of recs) {
      const k = ctx.clock.monthKey(recordMs(ctx, r));
      activityByMonth[k] = (activityByMonth[k] ?? 0) + 1;
    }
    const sortedMonths: Record<string, number> = {};
    for (const k of Object.keys(activityByMonth).sort()) sortedMonths[k] = activityByMonth[k]!;
    const people = new Set<string>();
    for (const d of x.c.docs) for (const p of d.participants) people.add(p);
    const kinds = new Set(recs.map((r) => r.kind));
    const chatIds = new Set(recs.filter((r) => r.kind === "chat").map((r) => (r as { chatId: string }).chatId));
    const signals = {
      subjects: x.c.docs.filter((d) => d.kind === "mail").length,
      meetingSeries: x.c.docs.filter((d) => d.kind === "meeting" && d.isSeries).length,
      channels: x.c.docs.filter((d) => d.kind === "channel").length,
      files: recs.filter((r) => r.kind === "file").length,
      tasks: recs.filter((r) => r.kind === "task").length,
      chats: chatIds.size,
    };
    // Representative evidence: first and last record, plus one per signal kind.
    const reps = new Map<string, AnyRecord>();
    const first = recs[0];
    const last = recs[recs.length - 1];
    if (first) reps.set(first.id, first);
    for (const kind of ["meeting", "channel", "file", "task", "chat"] as const) {
      const r = recs.find((y) => y.kind === kind && (kind !== "meeting" || (y as { seriesMasterId?: string }).seriesMasterId));
      if (r) reps.set(r.id, r);
    }
    if (last) reps.set(last.id, last);
    const evs = [...reps.values()].slice(0, 6).map((r) => evidenceFromRecord(ctx, r));
    appendAll(evidence, evs);
    const codes = [...new Set(x.c.docs.flatMap((d) => [...d.codeLabels.entries()].filter(([k]) => x.c.anchors.has(k)).map(([, v]) => v)))].sort();
    const activeMonths = Object.keys(sortedMonths).length;
    const score = clamp01(0.4 * (recs.length / maxActivity) + 0.25 * (activeMonths / Math.max(1, ctx.months.length)) + 0.2 * (kinds.size / 6) + 0.15 * Math.min(1, people.size / 8));
    return {
      id,
      name: x.name,
      status: "inferred",
      provenance: "heuristic",
      aliases: x.aliases.filter((a) => a.toLowerCase() !== x.name.toLowerCase()).slice(0, 5),
      keywords: keywordsOf(x.c, df, n),
      codes,
      firstActivity: new Date(first ? recordMs(ctx, first) : ctx.startMs).toISOString(),
      lastActivity: new Date(last ? recordMs(ctx, last) : ctx.startMs).toISOString(),
      activityByMonth: sortedMonths,
      totalActivity: recs.length,
      share: Math.round((recs.length / totalAssigned) * 1000) / 1000,
      collaboratorIds: [],
      evidenceIds: evs.map((e) => e.id),
      signals,
      score: Math.round(score * 1000) / 1000,
    } satisfies Project;
  });

  // Renames and hides.
  for (const r of ov.renames ?? []) {
    const p = projects.find((y) => matches(r.project, y));
    if (p) {
      p.name = r.name;
      p.status = "confirmed";
      p.provenance = "user";
    }
  }
  for (const h of ov.hidden ?? []) {
    const p = projects.find((y) => matches(h, y));
    if (p) p.status = "hidden";
  }
  projects.sort((a, b) => b.totalActivity - a.totalActivity || a.name.localeCompare(b.name));
  return { projects, assignment, evidence, docs };
}
