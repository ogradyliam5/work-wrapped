import { clamp01, stableId, type EventCandidate, type Project, type WrappedReport } from "@workwrapped/schema";
import { headlineFor } from "./achievements";
import { safePlanSlides, type SlidePlanner } from "./slides";
import { foldDiacritics } from "./text";

/**
 * Pure report-level project corrections. Each returns a NEW report (input untouched) with
 * `version` incremented, `updatedAt` set, shares recomputed, dependent achievements/timeline refreshed and
 * slides re-planned. For exact activity numbers after a split, re-run `analyse` with
 * `projectOverrides` (the report alone does not hold every underlying record).
 */
export interface EditOptions {
  now?: string;
  /** Re-plan slides (default true). */
  replan?: boolean;
  planSlides?: SlidePlanner;
}

function clone(report: WrappedReport): WrappedReport {
  return structuredClone(report);
}

function visible(p: Project): boolean {
  return p.status !== "hidden" && p.status !== "merged";
}

function finish(report: WrappedReport, changed: ReadonlySet<string>, opts: EditOptions = {}): WrappedReport {
  const total = report.projects.filter(visible).reduce((s, p) => s + p.totalActivity, 0) || 1;
  for (const p of report.projects) p.share = visible(p) ? Math.round((p.totalActivity / total) * 1000) / 1000 : 0;
  const byId = new Map(report.projects.map((p) => [p.id, p] as const));
  const events = new Map(report.events.map((e) => [e.id, e] as const));
  for (const a of report.achievements) {
    const e = events.get(a.eventId);
    if (!e || !e.projectId || !changed.has(e.projectId)) continue;
    const p = byId.get(e.projectId);
    a.headline = headlineFor(e, p && visible(p) ? p.name : undefined);
  }
  for (const t of report.timeline) {
    if (!t.refId || !changed.has(t.refId)) continue;
    const p = byId.get(t.refId);
    if (!p) continue;
    if (t.kind === "project-start") t.label = `First activity on ${p.name}`;
    if (t.kind === "project-peak") t.label = t.label.replace(/^.* peaked in /, `${p.name} peaked in `);
  }
  report.timeline = report.timeline.filter((t) => !(t.refId && (t.kind === "project-start" || t.kind === "project-peak") && byId.get(t.refId)?.status === "merged"));
  report.version += 1;
  report.updatedAt = opts.now ?? new Date().toISOString();
  if (opts.replan !== false) {
    const { slides: _old, ...rest } = report;
    report.slides = safePlanSlides(rest, opts.planSlides);
  }
  return report;
}

function find(report: WrappedReport, ref: string): Project {
  const p = report.projects.find((x) => x.id === ref) ?? report.projects.find((x) => x.name.toLowerCase() === ref.toLowerCase());
  if (!p) throw new Error(`Unknown project: ${ref}`);
  return p;
}

export function renameProject(report: WrappedReport, projectId: string, name: string, opts?: EditOptions): WrappedReport {
  const r = clone(report);
  const p = find(r, projectId);
  const trimmed = name.trim();
  if (trimmed.length < 2) throw new Error("Project name too short");
  if (p.name !== trimmed && !p.aliases.includes(p.name)) p.aliases = [p.name, ...p.aliases].slice(0, 6);
  p.name = trimmed;
  p.status = p.status === "inferred" ? "confirmed" : p.status;
  p.provenance = "user";
  for (const c of r.collaborationGraph.communities) if (c.label === report.projects.find((x) => x.id === p.id)?.name) c.label = trimmed;
  return finish(r, new Set([p.id]), opts);
}

export function hideProject(report: WrappedReport, projectId: string, opts?: EditOptions): WrappedReport {
  const r = clone(report);
  const p = find(r, projectId);
  p.status = "hidden";
  return finish(r, new Set([p.id]), opts);
}

export function unhideProject(report: WrappedReport, projectId: string, opts?: EditOptions): WrappedReport {
  const r = clone(report);
  const p = find(r, projectId);
  if (p.status === "hidden") p.status = "confirmed";
  return finish(r, new Set([p.id]), opts);
}

/** Merge sources into target: activity, signals, people, evidence and events move to the target. */
export function mergeProjects(report: WrappedReport, sourceIds: readonly string[], targetId: string, opts?: EditOptions): WrappedReport {
  const r = clone(report);
  const target = find(r, targetId);
  const sources = sourceIds.map((id) => find(r, id)).filter((p) => p.id !== target.id && p.status !== "merged");
  const ids = new Set(sources.map((s) => s.id));
  for (const s of sources) {
    for (const [m, v] of Object.entries(s.activityByMonth)) target.activityByMonth[m] = (target.activityByMonth[m] ?? 0) + v;
    target.totalActivity += s.totalActivity;
    if (s.firstActivity < target.firstActivity) target.firstActivity = s.firstActivity;
    if (s.lastActivity > target.lastActivity) target.lastActivity = s.lastActivity;
    target.keywords = [...new Set([...target.keywords, ...s.keywords])].slice(0, 12);
    target.codes = [...new Set([...target.codes, ...s.codes])].sort();
    target.aliases = [...new Set([...target.aliases, s.name, ...s.aliases])].filter((a) => a !== target.name).slice(0, 8);
    target.collaboratorIds = [...new Set([...target.collaboratorIds, ...s.collaboratorIds])];
    target.evidenceIds = [...new Set([...target.evidenceIds, ...s.evidenceIds])];
    for (const k of Object.keys(target.signals) as Array<keyof Project["signals"]>) target.signals[k] += s.signals[k];
    target.score = clamp01(Math.max(target.score, s.score));
    s.status = "merged";
    s.mergedInto = target.id;
  }
  target.activityByMonth = Object.fromEntries(Object.entries(target.activityByMonth).sort((a, b) => a[0].localeCompare(b[0])));
  target.status = "confirmed";
  target.provenance = "user";
  for (const e of r.events) if (e.projectId && ids.has(e.projectId)) e.projectId = target.id;
  for (const c of r.collaborators) if (c.projectIds.some((p) => ids.has(p))) c.projectIds = [...new Set(c.projectIds.map((p) => (ids.has(p) ? target.id : p)))];
  return finish(r, new Set([target.id, ...ids]), opts);
}

/**
 * Split items matching any keyword out of a project into a new user-confirmed project. Moves events,
 * evidence and keywords; activity moves in proportion to the moved evidence per month (approximate —
 * re-run analyse with projectOverrides.splits for exact counts).
 */
export function splitProject(report: WrappedReport, projectId: string, spec: { name: string; keywords: readonly string[] }, opts?: EditOptions): WrappedReport {
  const r = clone(report);
  const src = find(r, projectId);
  const kws = spec.keywords.map((k) => foldDiacritics(k).toLowerCase()).filter(Boolean);
  if (kws.length === 0) throw new Error("splitProject needs at least one keyword");
  const hit = (text: string | undefined) => !!text && kws.some((k) => foldDiacritics(text).toLowerCase().includes(k));
  const evidence = new Map(r.evidence.map((e) => [e.id, e] as const));
  const movedEvents: EventCandidate[] = r.events.filter((e) => e.projectId === src.id && (hit(e.title) || hit(e.description) || e.signals.some(hit)));
  const movedEvidence = new Set<string>([...src.evidenceIds.filter((id) => hit(evidence.get(id)?.title)), ...movedEvents.flatMap((e) => e.evidenceIds)]);
  const id = stableId("prj", "split", spec.name.toLowerCase());
  const monthOf = (iso: string) => iso.slice(0, 7);
  const movedByMonth: Record<string, number> = {};
  const allByMonth: Record<string, number> = {};
  for (const evId of new Set([...src.evidenceIds, ...movedEvents.flatMap((e) => e.evidenceIds)])) {
    const ev = evidence.get(evId);
    if (!ev) continue;
    const m = monthOf(ev.occurredAt);
    allByMonth[m] = (allByMonth[m] ?? 0) + 1;
    if (movedEvidence.has(evId)) movedByMonth[m] = (movedByMonth[m] ?? 0) + 1;
  }
  const activityByMonth: Record<string, number> = {};
  for (const [m, v] of Object.entries(src.activityByMonth)) {
    const frac = (movedByMonth[m] ?? 0) / Math.max(1, allByMonth[m] ?? 0);
    const moved = Math.round(v * frac);
    if (moved > 0) {
      activityByMonth[m] = moved;
      src.activityByMonth[m] = v - moved;
    }
  }
  const total = Object.values(activityByMonth).reduce((s, v) => s + v, 0);
  src.totalActivity -= total;
  const dates = [...movedEvidence].map((x) => evidence.get(x)?.occurredAt).filter((x): x is string => !!x).sort();
  const created: Project = {
    id,
    name: spec.name.trim(),
    status: "confirmed",
    provenance: "user",
    aliases: [],
    keywords: [...new Set([...kws, ...src.keywords.filter(hit)])].slice(0, 8),
    codes: [],
    firstActivity: dates[0] ?? src.firstActivity,
    lastActivity: dates[dates.length - 1] ?? src.lastActivity,
    activityByMonth,
    totalActivity: total,
    share: 0,
    collaboratorIds: [],
    evidenceIds: [...movedEvidence],
    signals: { subjects: 0, meetingSeries: 0, channels: 0, files: 0, tasks: 0, chats: 0 },
    score: src.score,
  };
  src.evidenceIds = src.evidenceIds.filter((e) => !movedEvidence.has(e));
  src.keywords = src.keywords.filter((k) => !hit(k));
  for (const e of movedEvents) e.projectId = id;
  r.projects.push(created);
  return finish(r, new Set([src.id, id]), opts);
}
