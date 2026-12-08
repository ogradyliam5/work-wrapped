import { periodWords, type PeriodWords } from "./period";
import type {
  Achievement,
  Collaborator,
  Metric,
  NarrativeText,
  Project,
  Provenance,
  SourceType,
  Theme,
} from "@workwrapped/schema";
import { monthsBetween } from "@workwrapped/schema";
import { DEFAULT_LOCALE } from "./format";
import { findMetric, STORY_METRICS, type StoryMetricKey } from "./metrics";
import { categoryFor, compareMoments, isEligibleEvent, isStrong, isUserChosen, type Moment } from "./moments";
import type { PlanOptions, ReportInput, StoryReport } from "./types";

export type SourceState = "ok" | "partial" | "off";

export interface MetricView {
  metric: Metric;
  value: number;
  /** "at least": some data couldn't be read (a source stopped early, lost history or was denied). */
  lowerBound: boolean;
  /** Counted through search, which can miss a few items: footnoted instead of "at least". */
  fromSearch?: boolean;
  /** "about": completeness estimate. */
  estimate: boolean;
}

export interface ProjectView {
  id: string;
  name: string;
  inferred: boolean;
  /** Ids rolled up into this project (itself plus anything merged into it). */
  memberIds: string[];
  provenance: Provenance[];
  activityByMonth: Record<string, number>;
  totalActivity: number;
  share: number;
  score: number;
  collaboratorIds: string[];
  evidenceIds: string[];
  keywords: string[];
  /** Validated AI/user narrative for this project (from report.narrative.projectStories). */
  story?: NarrativeText;
  summary?: string;
  summaryProvenance?: Provenance;
  firstActivity: string;
  lastActivity: string;
  monthsActive: number;
}

export interface ResolvedPrefs {
  showArchetype: boolean;
  showLookingAhead: boolean;
  excludedPeople: string[];
  excludedKeywords: string[];
  sources: Partial<Record<SourceType, boolean>>;
}

export interface PlanContext {
  report: StoryReport;
  locale: string;
  /** Seed for copy variation: differs per report so users don't all read the same words. */
  seed: string;
  prefs: ResolvedPrefs;
  periodMonths: string[];
  nextYearLabel: string;
  /** How the copy names the period ("your 2026", "your promotion period"). */
  period: PeriodWords;
  sourceState(s: SourceType): SourceState;
  metric(key: StoryMetricKey): MetricView | undefined;
  /** Visible projects (hidden removed, merged rolled up), most significant first. */
  projects: ProjectView[];
  /** The visible project an id resolves to (follows merges); undefined when hidden/unknown. */
  projectFor(id: string | undefined): ProjectView | undefined;
  isHiddenProject(id: string | undefined): boolean;
  collaborators: Collaborator[];
  /** How many collaborators the user excluded (used to adjust aggregate counts). */
  excludedCollaborators: { total: number; new: number };
  themes: Theme[];
  /** Eligible moments, ranked (achievements first, then importance). */
  moments: Moment[];
  hasExcludedKeyword(text: string | undefined): boolean;
  narrative(text: NarrativeText | undefined): NarrativeText | undefined;
}

const OFF_STATUSES = new Set(["unavailable", "denied", "not-requested", "error"]);

/** Coverage notes that describe a known limit rather than missing data (see sourceState). */
const BENIGN_NOTES = [
  /\bHTTP 40[34]\b/i, // a chat you no longer have access to
  /no longer have access/i,
  /^Search results capped at \d+ of about \d+ documents/i,
  /^Documents \(Word.*\) come from Microsoft Search/i,
  /Last modified by me/i,
  /^Earliest retained item is/i,
];
export const isBenignCoverageNote = (note: string) => BENIGN_NOTES.some((r) => r.test(note));

const lc = (s: string | undefined) => (s ?? "").toLowerCase();

function resolvePrefs(opts: PlanOptions): ResolvedPrefs {
  const p = opts.preferences ?? {};
  return {
    showArchetype: p.showArchetype ?? true,
    showLookingAhead: p.showLookingAhead ?? true,
    excludedPeople: (p.excludedPeople ?? []).map(lc).filter(Boolean),
    excludedKeywords: (p.excludedKeywords ?? []).map(lc).map((k) => k.trim()).filter(Boolean),
    sources: { ...(p.sources ?? {}) },
  };
}

function monthsWithActivity(byMonth: Record<string, number>): number {
  return Object.values(byMonth).filter((v) => v > 0).length;
}

/**
 * Defensive normalisation: the planner may be handed a report assembled in code rather than
 * parsed by zod, so collection fields that have schema defaults are filled in here.
 */
function normalise(input: ReportInput): StoryReport {
  const r = input as Partial<StoryReport> & Pick<StoryReport, "reportId" | "user" | "period">;
  return {
    ...(r as StoryReport),
    coverage: r.coverage ?? [],
    metrics: r.metrics ?? [],
    collaborators: r.collaborators ?? [],
    collaborationGraph: { edges: r.collaborationGraph?.edges ?? [], communities: r.collaborationGraph?.communities ?? [] },
    projects: r.projects ?? [],
    themes: r.themes ?? [],
    events: r.events ?? [],
    achievements: r.achievements ?? [],
    timeline: r.timeline ?? [],
    evidence: r.evidence ?? [],
    providersApplied: r.providersApplied ?? [],
    narrative: { ...r.narrative, projectStories: r.narrative?.projectStories ?? {}, lookingAhead: r.narrative?.lookingAhead ?? [] },
  };
}

export function buildContext(input: ReportInput, opts: PlanOptions = {}): PlanContext {
  const report = normalise(input);
  const prefs = resolvePrefs(opts);
  const locale = report.user.locale || DEFAULT_LOCALE;
  const seed = `${report.reportId}|${report.user.id}`;
  const periodMonths = monthsBetween(report.period.start, report.period.end);
  const period = periodWords(report.period);
  const nextYearLabel = period.next;

  const hasExcludedKeyword = (text: string | undefined) => {
    if (!text || prefs.excludedKeywords.length === 0) return false;
    const t = text.toLowerCase();
    return prefs.excludedKeywords.some((k) => t.includes(k));
  };

  // ---- Sources ----
  const sourceState = (s: SourceType): SourceState => {
    if (prefs.sources[s] === false) return "off";
    const cov = report.coverage.find((c) => c.source === s);
    if (!cov) return "ok";
    if (OFF_STATUSES.has(cov.status)) return "off";
    // "At least" is for real gaps only: a source that stopped early, was cancelled or failed part-way.
    // Not gaps: a search source (files) reaching its result cap, chats you no longer have access to, and
    // history that simply starts after the period began (a footnote says so). Reports saved before
    // this rule marked those partial, so their notes are checked too.
    if (cov.status === "partial" && !(cov.notes ?? []).every(isBenignCoverageNote)) return "partial";
    if (cov.status === "partial" && (cov.notes ?? []).length === 0) return "partial";
    return "ok";
  };

  const metric = (key: StoryMetricKey): MetricView | undefined => {
    const m = findMetric(report.metrics, key);
    if (!m || !Number.isFinite(m.value)) return undefined;
    const primary = STORY_METRICS[key].source;
    if (primary && sourceState(primary) === "off") return undefined;
    const states = m.sources.map(sourceState);
    if (states.length > 0 && states.every((s) => s === "off")) return undefined;
    const lowerBound = m.completeness === "partial" || states.includes("partial");
    return { metric: m, value: m.value, lowerBound, estimate: m.completeness === "estimate", fromSearch: m.completeness === "lower-bound" && !lowerBound };
  };

  // ---- Projects: drop hidden, roll merged projects into their target ----
  const byId = new Map(report.projects.map((p) => [p.id, p] as const));
  const rootOf = (p: Project | undefined, seen = new Set<string>()): Project | undefined => {
    if (!p || seen.has(p.id)) return undefined;
    seen.add(p.id);
    if (p.status === "hidden") return undefined;
    if (p.status === "merged") return p.mergedInto ? rootOf(byId.get(p.mergedInto), seen) : undefined;
    if (hasExcludedKeyword(p.name)) return undefined;
    return p;
  };

  const rootIdOf = new Map<string, string>();
  const groups = new Map<string, Project[]>();
  for (const p of report.projects) {
    const root = rootOf(p);
    if (!root) continue;
    rootIdOf.set(p.id, root.id);
    const g = groups.get(root.id) ?? [];
    g.push(p);
    groups.set(root.id, g);
  }

  const views = new Map<string, ProjectView>();
  for (const [rootId, members] of groups) {
    const root = byId.get(rootId)!;
    const ordered = [root, ...members.filter((m) => m.id !== rootId)];
    const activityByMonth: Record<string, number> = {};
    for (const m of ordered) {
      for (const [k, v] of Object.entries(m.activityByMonth)) activityByMonth[k] = (activityByMonth[k] ?? 0) + v;
    }
    const uniq = <T,>(xs: T[]) => [...new Set(xs)];
    const projectStory = ordered
      .map((m) => report.narrative?.projectStories?.[m.id])
      .find((t): t is NarrativeText => !!t && t.text.trim().length > 0);
    const summarySource = ordered.find((m) => m.summary);
    views.set(rootId, {
      id: rootId,
      name: root.name,
      inferred: root.status === "inferred",
      memberIds: ordered.map((m) => m.id),
      provenance: uniq(ordered.map((m) => m.provenance)),
      activityByMonth,
      totalActivity: ordered.reduce((a, m) => a + m.totalActivity, 0),
      share: Math.min(1, ordered.reduce((a, m) => a + m.share, 0)),
      score: Math.max(...ordered.map((m) => m.score)),
      collaboratorIds: uniq(ordered.flatMap((m) => m.collaboratorIds)),
      evidenceIds: uniq(ordered.flatMap((m) => m.evidenceIds)),
      keywords: uniq(ordered.flatMap((m) => m.keywords)).filter((k) => !hasExcludedKeyword(k)),
      story: projectStory,
      summary: summarySource?.summary,
      summaryProvenance: summarySource?.provenance,
      firstActivity: ordered.map((m) => m.firstActivity).sort()[0] ?? root.firstActivity,
      lastActivity: ordered.map((m) => m.lastActivity).sort().at(-1) ?? root.lastActivity,
      monthsActive: monthsWithActivity(activityByMonth),
    });
  }

  // User-declared aliases: "alias" is another name for "project".
  for (const { alias, project } of opts.preferences?.projectAliases ?? []) {
    const from = [...views.values()].find((v) => lc(v.name) === lc(alias));
    if (!from) continue;
    const to = [...views.values()].find((v) => v !== from && lc(v.name) === lc(project));
    if (!to) {
      from.name = project;
      continue;
    }
    for (const [k, v] of Object.entries(from.activityByMonth)) to.activityByMonth[k] = (to.activityByMonth[k] ?? 0) + v;
    to.memberIds.push(...from.memberIds);
    to.totalActivity += from.totalActivity;
    to.share = Math.min(1, to.share + from.share);
    to.score = Math.max(to.score, from.score);
    to.collaboratorIds = [...new Set([...to.collaboratorIds, ...from.collaboratorIds])];
    to.evidenceIds = [...new Set([...to.evidenceIds, ...from.evidenceIds])];
    to.keywords = [...new Set([...to.keywords, ...from.keywords])];
    to.provenance = [...new Set([...to.provenance, ...from.provenance, "user" as const])];
    to.monthsActive = monthsWithActivity(to.activityByMonth);
    for (const id of from.memberIds) rootIdOf.set(id, to.id);
    views.delete(from.id);
  }

  const projects = [...views.values()].sort(
    (a, b) => b.share - a.share || b.score - a.score || b.totalActivity - a.totalActivity || (a.id < b.id ? -1 : 1),
  );
  const projectFor = (id: string | undefined) => {
    if (!id) return undefined;
    const r = rootIdOf.get(id);
    return r ? views.get(r) : undefined;
  };
  const isHiddenProject = (id: string | undefined) => !!id && byId.has(id) && !projectFor(id);

  // ---- People ----
  const isExcludedPerson = (c: Collaborator) =>
    prefs.excludedPeople.length > 0 &&
    prefs.excludedPeople.some((x) => x === lc(c.id) || x === lc(c.email) || x === lc(c.displayName));
  const excluded = report.collaborators.filter(isExcludedPerson);
  const collaborators = report.collaborators.filter((c) => !isExcludedPerson(c));

  // ---- Themes ----
  const themes = report.themes
    .filter((t) => t.weight > 0 && !hasExcludedKeyword(t.label) && !t.keywords.some((k) => hasExcludedKeyword(k)))
    .sort((a, b) => b.weight - a.weight || (a.label < b.label ? -1 : 1));

  // ---- Moments ----
  const achievementByEvent = new Map<string, Achievement>();
  for (const a of [...report.achievements].sort((x, y) => x.rank - y.rank)) {
    if (!achievementByEvent.has(a.eventId)) achievementByEvent.set(a.eventId, a);
  }
  const candidates: Moment[] = [];
  for (const e of report.events) {
    if (!isEligibleEvent(e)) continue;
    if (isHiddenProject(e.projectId)) continue;
    if (hasExcludedKeyword(e.title) || hasExcludedKeyword(e.description)) continue;
    const a = achievementByEvent.get(e.id);
    const pv = projectFor(e.projectId);
    candidates.push({
      event: e,
      achievement: a,
      category: categoryFor(e, a),
      projectId: pv?.id,
      projectName: pv?.name,
      userChosen: isUserChosen(e),
      strong: isStrong(e),
    });
  }
  // De-duplicate by cluster: keep the best-ranked event of each cluster.
  candidates.sort(compareMoments);
  const seenClusters = new Set<string>();
  const moments = candidates.filter((m) => {
    const k = m.event.clusterKey || m.event.id;
    if (seenClusters.has(k)) return false;
    seenClusters.add(k);
    return true;
  });

  const narrative = (t: NarrativeText | undefined) => (t && t.text.trim().length > 0 ? t : undefined);

  return {
    report,
    locale,
    seed,
    prefs,
    periodMonths,
    nextYearLabel,
    period,
    sourceState,
    metric,
    projects,
    projectFor,
    isHiddenProject,
    collaborators,
    excludedCollaborators: { total: excluded.length, new: excluded.filter((c) => c.isNew).length },
    themes,
    moments,
    hasExcludedKeyword,
    narrative,
  };
}
