import { SCHEMA_VERSION, stableId, type Dataset, type Evidence, type WrappedReport } from "@workwrapped/schema";
import { selectAchievements } from "./achievements";
import { buildCollaboration } from "./collaboration";
import { createContext, totalRecords } from "./context";
import { extractEvents } from "./events/extract";
import { computeMetrics } from "./metrics";
import type { AnalyseOptions } from "./options";
import { discoverProjects } from "./projects";
import { rankEvents } from "./ranking";
import { safePlanSlides } from "./slides";
import { deriveThemes } from "./themes";
import { buildTimeline } from "./timeline";

/**
 * Version 0: the deterministic analytics engine. Pure, synchronous, no network, no AI.
 * Same dataset + same options => byte-identical report.
 */
export function analyse(dataset: Dataset, options: AnalyseOptions = {}): WrappedReport {
  const ctx = createContext(dataset, options);
  const metrics = computeMetrics(ctx);
  const discovery = discoverProjects(ctx);
  const collab = buildCollaboration(ctx, { projects: discovery.projects, assignment: discovery.assignment });
  const projects = discovery.projects.map((p) => ({
    ...p,
    collaboratorIds: collab.collaborators.filter((c) => c.projectIds.includes(p.id)).map((c) => c.id),
  }));
  const extraction = extractEvents(ctx, { assignment: discovery.assignment, projects });
  const ranked = rankEvents(extraction.events, ctx, { projects });
  const achievements = selectAchievements(ranked.events, {
    highlightIds: ranked.highlightIds,
    projects,
    localDate: (iso) => ctx.clock.parts(iso),
  });
  const themes = deriveThemes(ctx, { projects });
  const timeline = buildTimeline({
    events: ranked.events,
    achievements,
    projects,
    collaborators: collab.collaborators,
    timeZone: ctx.timeZone,
    periodStart: ctx.period.start,
    monthOf: (iso) => ctx.clock.monthKey(iso),
  });

  const referenced = new Set<string>([...ranked.events.flatMap((e) => e.evidenceIds), ...projects.flatMap((p) => p.evidenceIds)]);
  const evidence = new Map<string, Evidence>();
  for (const e of [...extraction.evidence, ...discovery.evidence]) if (referenced.has(e.id) && !evidence.has(e.id)) evidence.set(e.id, e);

  const reportId = options.reportId ?? stableId("rpt", dataset.user.id, dataset.period.start, dataset.period.end, ctx.options.mode);
  const runId = options.runId ?? stableId("run", dataset.user.id, dataset.period.start, dataset.period.end, ctx.now);
  const report: Omit<WrappedReport, "slides"> = {
    schemaVersion: SCHEMA_VERSION,
    reportId,
    runId,
    version: 0,
    user: dataset.user,
    period: dataset.period,
    mode: ctx.options.mode,
    ...(options.builtOn ? { builtOn: options.builtOn } : {}),
    providersApplied: ["analytics"],
    generatedAt: ctx.now,
    updatedAt: ctx.now,
    coverage: dataset.coverage,
    metrics,
    collaborators: collab.collaborators,
    collaborationGraph: collab.graph,
    projects,
    themes,
    events: ranked.events,
    achievements,
    timeline,
    narrative: { projectStories: {}, lookingAhead: [] },
    evidence: [...evidence.values()].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id)),
    appliedPatchIds: [],
    costs: [],
    funnel: {
      rawRecords: totalRecords(ctx.records),
      candidateEvents: extraction.events.length,
      significantCandidates: ranked.significantIds.length,
      highlights: achievements.length,
      researchCandidates: ranked.researchIds.length,
    },
  };
  const slides = safePlanSlides(report, options.planSlides, options.preferences ? ctx.prefs : undefined);
  return { ...report, slides };
}
