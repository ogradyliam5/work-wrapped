import { stableId, type Dataset, type Project, type Theme } from "@workwrapped/schema";
import { toContext, type AnalysisContext } from "./context";
import { recordIndex, recordMs } from "./evidence";
import type { AnalyseOptions } from "./options";
import { buildProjectDocs, discoverProjects } from "./projects";
import { idf } from "./tfidf";
import { contentTokens, jaccard, normaliseSubject, rawTokens, titleCase } from "./text";

export type Trend = Theme["trend"];

/**
 * Trend of a monthly series: "seasonal" when most activity sits in a short burst, otherwise compare the
 * mean of the second half with the first half (>= 1.5x rising, <= 0.67x fading, else steady).
 */
export function classifyTrend(values: readonly number[]): Trend {
  const total = values.reduce((s, v) => s + v, 0);
  if (total === 0 || values.length < 2) return "steady";
  const active = values.filter((v) => v > 0).length;
  const sorted = [...values].sort((a, b) => b - a);
  const top3 = (sorted[0] ?? 0) + (sorted[1] ?? 0) + (sorted[2] ?? 0);
  const half = Math.floor(values.length / 2);
  const first = values.slice(0, half);
  const second = values.slice(half);
  const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0);
  const h1 = mean(first);
  const h2 = mean(second);
  if (values.length >= 6 && active <= Math.max(3, Math.ceil(values.length / 3)) && top3 / total >= 0.75 && h1 > 0 && h2 > 0) return "seasonal";
  if (h1 === 0 && h2 > 0) return "rising";
  if (h2 === 0 && h1 > 0) return active <= 3 ? "seasonal" : "fading";
  if (h2 >= 1.5 * h1) return "rising";
  if (h2 <= (1 / 1.5) * h1) return "fading";
  return "steady";
}

export interface ThemeInput {
  projects?: readonly Project[];
  maxThemes?: number;
}

/**
 * Cross-cutting themes: TF-IDF salient terms from titles (excluding names, organisation and project
 * names/codes, so themes complement projects), grouped by document co-occurrence.
 */
export function deriveThemes(input: Dataset | AnalysisContext, extra: ThemeInput = {}, options?: AnalyseOptions): Theme[] {
  const ctx = toContext(input, options);
  const projects = extra.projects ?? discoverProjects(ctx).projects;
  const maxThemes = extra.maxThemes ?? 8;
  const docs = buildProjectDocs(ctx);
  const exclude = new Set<string>([...ctx.people.nameTokens, ...ctx.orgTokens]);
  for (const p of projects) {
    for (const t of rawTokens(p.name)) exclude.add(t);
    for (const c of p.codes) exclude.add(c.toLowerCase());
  }
  const idx = recordIndex(ctx);
  const docTokens: Array<Set<string>> = [];
  const docMonths: Array<Map<string, number>> = [];
  for (const d of docs) {
    const toks = new Set<string>();
    for (const title of d.titles) for (const t of contentTokens(normaliseSubject(title), exclude)) toks.add(t);
    docTokens.push(toks);
    const months = new Map<string, number>();
    for (const id of d.recordIds) {
      const r = idx.get(id);
      if (!r) continue;
      const k = ctx.clock.monthKey(recordMs(ctx, r));
      months.set(k, (months.get(k) ?? 0) + 1);
    }
    docMonths.push(months);
  }
  const n = docs.length;
  const df = new Map<string, number>();
  const recs = new Map<string, number>();
  const docSets = new Map<string, Set<number>>();
  docTokens.forEach((toks, i) => {
    const size = docs[i]!.recordIds.length;
    for (const t of toks) {
      df.set(t, (df.get(t) ?? 0) + 1);
      recs.set(t, (recs.get(t) ?? 0) + size);
      let s = docSets.get(t);
      if (!s) docSets.set(t, (s = new Set()));
      s.add(i);
    }
  });
  const salient = [...df.entries()]
    .filter(([t, k]) => k >= 2 && t.length >= 3)
    .map(([t, k]) => ({ t, s: Math.log1p(recs.get(t) ?? 0) * idf(k, n) }))
    .sort((a, b) => b.s - a.s || a.t.localeCompare(b.t))
    .slice(0, 30);

  const groups: Array<{ head: string; terms: string[]; docs: Set<number> }> = [];
  for (const { t } of salient) {
    const ds = docSets.get(t)!;
    const g = groups.find((x) => x.terms.length < 4 && jaccard(x.docs, ds) >= 0.34);
    if (g) {
      g.terms.push(t);
      for (const d of ds) g.docs.add(d);
    } else if (groups.length < maxThemes * 2) groups.push({ head: t, terms: [t], docs: new Set(ds) });
  }

  const titles = docs.flatMap((d) => [...d.titles].map((x) => ` ${normaliseSubject(x)} `));
  const label = (g: (typeof groups)[number]) => {
    for (const other of g.terms.slice(1)) {
      if (titles.some((x) => x.includes(` ${g.head} ${other} `))) return titleCase(`${g.head} ${other}`);
      if (titles.some((x) => x.includes(` ${other} ${g.head} `))) return titleCase(`${other} ${g.head}`);
    }
    return titleCase(g.head);
  };
  const built = groups.map((g) => {
    const byMonth: Record<string, number> = Object.fromEntries(ctx.months.map((m) => [m, 0]));
    for (const i of g.docs) for (const [m, c] of docMonths[i]!) if (m in byMonth) byMonth[m]! += c;
    const total = Object.values(byMonth).reduce((s, v) => s + v, 0);
    return { g, byMonth, total, label: label(g) };
  });
  const kept = built.filter((b) => b.total >= 10).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
  const seen = new Set<string>();
  const unique = kept.filter((b) => (seen.has(b.label.toLowerCase()) ? false : (seen.add(b.label.toLowerCase()), true))).slice(0, maxThemes);
  const max = Math.max(1, ...unique.map((b) => b.total));
  return unique.map((b) => ({
    id: stableId("thm", b.label.toLowerCase()),
    label: b.label,
    keywords: b.g.terms,
    weight: Math.round((b.total / max) * 1000) / 1000,
    trend: classifyTrend(ctx.months.map((m) => b.byMonth[m] ?? 0)),
    byMonth: b.byMonth,
    provenance: "heuristic",
  }));
}
