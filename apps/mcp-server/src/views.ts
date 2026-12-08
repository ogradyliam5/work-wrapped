import type { Evidence, EventCandidate, Project, UserPreferences, WrappedReport, WrappedSlide } from "@workwrapped/schema";
import { monthLabel } from "@workwrapped/schema";
import { isBenignCoverageNote } from "@workwrapped/story";

/**
 * Read-model projections of a report for tool results. Model-visible projections carry
 * no message excerpts, links or e-mail addresses unless the tool's purpose is evidence.
 */

const HIDDEN_REVIEW = new Set<EventCandidate["reviewState"]>(["hidden", "rejected"]);

export function hiddenEventIds(report: WrappedReport): Set<string> {
  return new Set(report.events.filter((e) => HIDDEN_REVIEW.has(e.reviewState)).map((e) => e.id));
}

export const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-GB") : n.toLocaleString("en-GB", { maximumFractionDigits: 1 }));
const pct = (share: number) => Math.round(share * 100);

function monthsActive(p: Project): number {
  return Object.values(p.activityByMonth).filter((v) => v > 0).length;
}

function visibleProjects(report: WrappedReport): Project[] {
  return report.projects.filter((p) => p.status !== "hidden" && p.status !== "merged").sort((a, b) => b.share - a.share);
}

function eventById(report: WrappedReport, id: string): EventCandidate | undefined {
  return report.events.find((e) => e.id === id);
}

function projectName(report: WrappedReport, projectId?: string): string | undefined {
  return projectId ? report.projects.find((p) => p.id === projectId)?.name : undefined;
}

// ------------------------------------------------------------------ slides

type MomentLike = { eventId: string };
const keepMoments = <T extends MomentLike>(items: T[], hidden: Set<string>) => items.filter((m) => !hidden.has(m.eventId));

/**
 * Collaborator ids the person excluded (by id, e-mail or display name, case-insensitive).
 * Excluded people disappear from every people scene; future builds skip them entirely.
 */
export function excludedCollaboratorIds(report: WrappedReport, prefs?: Pick<UserPreferences, "excludedPeople">): Set<string> {
  const wanted = new Set((prefs?.excludedPeople ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean));
  if (!wanted.size) return new Set();
  return new Set(
    report.collaborators
      .filter((c) => wanted.has(c.id.toLowerCase()) || (c.email && wanted.has(c.email.toLowerCase())) || wanted.has(c.displayName.toLowerCase()))
      .map((c) => c.id),
  );
}

/** Slides the user should see: applies display preferences and hides reviewed-out events and excluded people. */
export function visibleSlides(report: WrappedReport, prefs?: UserPreferences): WrappedSlide[] {
  const hidden = hiddenEventIds(report);
  const excluded = excludedCollaboratorIds(report, prefs);
  const out: WrappedSlide[] = [];
  for (const slide of [...report.slides].sort((a, b) => a.order - b.order)) {
    if (slide.scene === "work-style" && prefs?.showArchetype === false) continue;
    if (slide.scene === "looking-ahead" && prefs?.showLookingAhead === false) continue;
    const s = structuredClone(slide);
    switch (s.scene) {
      case "standout-moments":
        s.data.moments = keepMoments(s.data.moments, hidden);
        if (!s.data.moments.length) continue;
        break;
      case "problems-solved":
      case "growth":
        s.data.items = keepMoments(s.data.items, hidden);
        if (!s.data.items.length) continue;
        break;
      case "impact":
        s.data.items = keepMoments(s.data.items, hidden);
        if (!s.data.items.length) continue;
        break;
      case "recognition":
        s.data.items = keepMoments(s.data.items, hidden);
        if (!s.data.items.length) continue;
        break;
      case "unexpected":
        if (hidden.has(s.data.moment.eventId)) continue;
        break;
      case "defining-achievement":
        if (hidden.has(s.data.moment.eventId)) continue;
        s.data.alternatives = s.data.alternatives.filter((a) => !hidden.has(a.eventId));
        break;
      case "milestones-timeline":
        s.data.entries = s.data.entries.filter((e) => !e.refId || !hidden.has(e.refId));
        // Stories saved before the timeline carried its period draw it from the report's.
        s.data.start ??= report.period.start;
        s.data.end ??= report.period.end;
        break;
      case "circle": {
        if (!excluded.size) break;
        const removed = s.data.nodes.filter((n) => excluded.has(n.id)).length;
        s.data.nodes = s.data.nodes.filter((n) => !excluded.has(n.id));
        s.data.edges = s.data.edges.filter((e) => !excluded.has(e.source) && !excluded.has(e.target));
        s.data.collaboratorCount = Math.max(0, s.data.collaboratorCount - removed);
        if (!s.data.nodes.length) continue;
        break;
      }
      case "connections":
        if (!excluded.size) break;
        s.data.people = s.data.people.filter((p) => !excluded.has(p.id));
        if (!s.data.people.length) continue;
        break;
      case "new-connections": {
        if (!excluded.size) break;
        const removed = s.data.people.filter((p) => excluded.has(p.id)).length;
        s.data.people = s.data.people.filter((p) => !excluded.has(p.id));
        s.data.count = Math.max(0, s.data.count - removed);
        if (!s.data.people.length) continue;
        break;
      }
      default:
        break;
    }
    out.push(s);
  }
  return out.map((s, i) => ({ ...s, order: i }));
}

/** One-line plain-text rendering of a slide (fallback for hosts without MCP Apps). */
export function describeSlide(slide: WrappedSlide): string {
  const head = [slide.kicker, slide.headline].filter(Boolean).join(" — ");
  let detail = "";
  switch (slide.scene) {
    case "year-in-motion":
      detail = slide.data.breakdown.map((b) => `${b.label}: ${fmt(b.value)}`).join(", ");
      break;
    case "meeting-marathon":
      detail = `${fmt(slide.data.hours)} hours across ${fmt(slide.data.meetings)} meetings (${fmt(slide.data.recurringSeries)} recurring series).`;
      break;
    case "rhythm":
      detail = `Peak month ${slide.data.peak.label}; busiest weekday ${slide.data.peakWeekday}.`;
      break;
    case "circle":
      detail = `${fmt(slide.data.collaboratorCount)} collaborators in ${slide.data.communities.length} circles.`;
      break;
    case "connections":
      detail = slide.data.people.slice(0, 5).map((p) => p.name).join(", ");
      break;
    case "new-connections":
      detail = `${fmt(slide.data.count)} new collaborators.`;
      break;
    case "top-projects":
      detail = slide.data.projects.map((p) => `${p.name} (${pct(p.share)}%)`).join(", ");
      break;
    case "biggest-project":
      detail = `${slide.data.project.name}: ${slide.data.monthsActive} months active, peak ${slide.data.peakMonth}.`;
      break;
    case "standout-moments":
      detail = slide.data.moments.map((m) => m.title).join("; ");
      break;
    case "problems-solved":
    case "growth":
    case "recognition":
      detail = slide.data.items.map((m) => m.title).join("; ");
      break;
    case "impact":
      detail = slide.data.items.map((m) => m.headline).join("; ");
      break;
    case "themes":
      detail = slide.data.themes.map((t) => t.label).join(", ");
      break;
    case "unexpected":
      detail = `${slide.data.moment.title} — ${slide.data.whyInteresting}`;
      break;
    case "work-style":
      detail = `${slide.data.label}: ${slide.data.description}`;
      break;
    case "milestones-timeline":
      detail = slide.data.entries.slice(0, 6).map((e) => e.label).join("; ");
      break;
    case "defining-achievement":
      detail = `${slide.data.headline}: ${slide.data.story}`;
      break;
    case "looking-ahead":
      detail = slide.data.suggestions.join("; ");
      break;
    case "summary":
      detail = slide.data.stats.map((s) => `${s.label} ${s.value}`).join(", ");
      break;
    default:
      break;
  }
  return detail ? `${head}: ${detail}` : head;
}

export function sceneIndex(slides: WrappedSlide[], selector: { slideId?: string; scene?: string; index?: number }): number {
  if (selector.slideId) return slides.findIndex((s) => s.id === selector.slideId);
  if (selector.scene) return slides.findIndex((s) => s.scene === selector.scene);
  if (selector.index !== undefined) return selector.index >= 0 && selector.index < slides.length ? selector.index : -1;
  return 0;
}

// ------------------------------------------------------------------ summary

export function reportSummary(report: WrappedReport, prefs?: UserPreferences) {
  const hidden = hiddenEventIds(report);
  const achievements = [...report.achievements]
    .filter((a) => !hidden.has(a.eventId))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 5)
    .map((a) => {
      const ev = eventById(report, a.eventId);
      return {
        achievementId: a.id,
        eventId: a.eventId,
        rank: a.rank,
        category: a.category,
        headline: a.headline,
        date: ev?.date,
        confidence: ev?.confidence,
        reviewState: ev?.reviewState,
        project: projectName(report, ev?.projectId),
      };
    });
  return {
    reportId: report.reportId,
    periodLabel: report.period.label,
    firstName: report.user.firstName,
    mode: report.mode,
    version: report.version,
    updatedAt: report.updatedAt,
    yearSummary: report.narrative.yearSummary?.text,
    archetype: prefs?.showArchetype === false ? undefined : report.narrative.archetype?.label,
    headlineMetrics: report.metrics.slice(0, 8).map((m) => ({
      id: m.id,
      label: m.label,
      value: m.value,
      unit: m.unit,
      valueLabel: m.valueLabel,
      completeness: plainCompleteness(report, m),
    })),
    topProjects: visibleProjects(report)
      .slice(0, 5)
      .map((p) => ({ projectId: p.id, name: p.name, sharePercent: pct(p.share), monthsActive: monthsActive(p), status: p.status })),
    topAchievements: achievements,
    coverage: coverageBrief(report),
    slideCount: visibleSlides(report, prefs).length,
  };
}

/**
 * Completeness as the model should say it: "partial" (some data couldn't be read: say "at least",
 * once), "from-search" (files found through search, which can miss a few: quote the number as is),
 * "estimate" or "complete". Mirrors the story's wording so chat and story agree.
 */
export function plainCompleteness(report: WrappedReport, m: WrappedReport["metrics"][number]): "complete" | "partial" | "from-search" | "estimate" {
  if (m.completeness === "estimate") return "estimate";
  // Same rule as the story: only a source that really stopped early or failed counts as a gap.
  const gap = m.sources.some((s) => {
    const c = report.coverage.find((x) => x.source === s);
    return !!c && c.status === "partial" && ((c.notes ?? []).length === 0 || !(c.notes ?? []).every(isBenignCoverageNote));
  });
  if (m.completeness === "partial" || gap) return "partial";
  return m.completeness === "lower-bound" ? "from-search" : "complete";
}

export function coverageBrief(report: WrappedReport) {
  const by = (pred: (s: WrappedReport["coverage"][number]["status"]) => boolean) =>
    report.coverage.filter((c) => pred(c.status)).map((c) => c.source);
  return {
    complete: by((s) => s === "complete"),
    partial: by((s) => s === "partial"),
    missing: by((s) => s === "unavailable" || s === "denied" || s === "error"),
    retentionGaps: report.coverage.filter((c) => c.retentionGapDetected).map((c) => c.source),
  };
}

export function summaryText(s: ReturnType<typeof reportSummary>): string {
  const lines = [`${s.firstName}'s WorkWrapped ${s.periodLabel}`];
  if (s.yearSummary) lines.push(s.yearSummary);
  if (s.headlineMetrics.length) {
    lines.push(`Headline numbers: ${s.headlineMetrics.slice(0, 4).map((m) => `${m.label} ${m.valueLabel ?? fmt(m.value)}`).join(", ")}.`);
  }
  if (s.topProjects.length) lines.push(`Top projects: ${s.topProjects.map((p) => `${p.name} (${p.sharePercent}%)`).join(", ")}.`);
  if (s.topAchievements.length) lines.push(`Top achievements: ${s.topAchievements.map((a) => a.headline).join("; ")}.`);
  if (s.coverage.partial.length || s.coverage.missing.length) {
    lines.push(`Coverage: partial for ${s.coverage.partial.join(", ") || "none"}; missing ${s.coverage.missing.join(", ") || "none"}.`);
  }
  return lines.join("\n");
}

// ------------------------------------------------------------------ projects

export function findProject(report: WrappedReport, sel: { projectId?: string; name?: string }): Project | undefined {
  if (sel.projectId) return report.projects.find((p) => p.id === sel.projectId);
  const q = sel.name?.trim().toLowerCase();
  if (!q) return visibleProjects(report)[0];
  const candidates = report.projects.filter((p) => p.status !== "hidden");
  return (
    candidates.find((p) => p.name.toLowerCase() === q) ??
    candidates.find((p) => p.aliases.some((a) => a.toLowerCase() === q)) ??
    candidates.find((p) => p.name.toLowerCase().includes(q) || q.includes(p.name.toLowerCase())) ??
    candidates.find((p) => p.keywords.some((k) => k.toLowerCase() === q))
  );
}

export function projectDetails(report: WrappedReport, project: Project) {
  const hidden = hiddenEventIds(report);
  const months = Object.entries(project.activityByMonth).sort(([a], [b]) => (a < b ? -1 : 1));
  const peak = months.reduce<[string, number] | undefined>((best, cur) => (!best || cur[1] > best[1] ? cur : best), undefined);
  const collaborators = report.collaborators
    .filter((c) => project.collaboratorIds.includes(c.id))
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 8)
    .map((c) => ({ id: c.id, name: c.displayName, isExternal: c.isExternal }));
  const milestones = report.events
    .filter((e) => e.projectId === project.id && !hidden.has(e.id))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map((e) => ({ eventId: e.id, date: e.date, title: e.title, type: e.type, confidence: e.confidence, reviewState: e.reviewState }));
  return {
    projectId: project.id,
    name: project.name,
    status: project.status,
    provenance: project.provenance,
    summary: report.narrative.projectStories[project.id]?.text ?? project.summary,
    sharePercent: pct(project.share),
    totalActivity: project.totalActivity,
    firstActivity: project.firstActivity,
    lastActivity: project.lastActivity,
    monthsActive: monthsActive(project),
    peakMonth: peak && peak[1] > 0 ? monthLabel(peak[0], true) : undefined,
    activityByMonth: months.map(([month, value]) => ({ month, label: monthLabel(month), value })),
    keywords: project.keywords.slice(0, 10),
    collaborators,
    milestones,
    evidenceCount: project.evidenceIds.length,
  };
}

// ------------------------------------------------------------------ evidence

export function evidenceItem(e: Evidence) {
  return {
    evidenceId: e.id,
    sourceType: e.sourceType,
    title: e.title,
    occurredAt: e.occurredAt,
    relationship: e.authorRelationship,
    excerpt: e.excerpt,
    link: e.accessStatus === "deleted" ? undefined : e.link,
    accessStatus: e.accessStatus,
    provider: e.provider,
  };
}

/** Evidence metadata only (no excerpt) for bulk UI payloads. */
export function evidenceStub(e: Evidence): Evidence {
  const { excerpt: _excerpt, ...rest } = e;
  return rest as Evidence;
}

export function resolveEvidenceTarget(
  report: WrappedReport,
  sel: { achievementId?: string; eventId?: string; evidenceIds?: string[] },
): { event?: EventCandidate; evidenceIds: string[] } | undefined {
  if (sel.evidenceIds?.length) return { evidenceIds: sel.evidenceIds };
  let eventId = sel.eventId;
  if (!eventId && sel.achievementId) eventId = report.achievements.find((a) => a.id === sel.achievementId)?.eventId;
  if (!eventId) return undefined;
  const event = eventById(report, eventId);
  return event ? { event, evidenceIds: event.evidenceIds } : undefined;
}

export function achievementEvidence(report: WrappedReport, target: { event?: EventCandidate; evidenceIds: string[] }, limit = 20) {
  const index = new Map(report.evidence.map((e) => [e.id, e]));
  const items = target.evidenceIds
    .map((id) => index.get(id))
    .filter((e): e is Evidence => !!e)
    .slice(0, limit)
    .map(evidenceItem);
  const achievement = target.event ? report.achievements.find((a) => a.eventId === target.event!.id) : undefined;
  return {
    event: target.event
      ? {
          eventId: target.event.id,
          title: target.event.title,
          date: target.event.date,
          type: target.event.type,
          contribution: target.event.contribution,
          confidence: target.event.confidence,
          verification: target.event.verification,
          reviewState: target.event.reviewState,
          uncertainties: target.event.uncertainties,
          sources: target.event.sourceTypes,
          project: projectName(report, target.event.projectId),
        }
      : undefined,
    achievement: achievement ? { achievementId: achievement.id, headline: achievement.headline, rank: achievement.rank } : undefined,
    evidence: items,
    missing: target.evidenceIds.length - items.length,
  };
}

// ------------------------------------------------------------------ coverage

export function coverageSummary(report: WrappedReport) {
  return {
    reportId: report.reportId,
    periodLabel: report.period.label,
    mode: report.mode,
    providersApplied: report.providersApplied,
    sources: report.coverage.map((c) => ({
      source: c.source,
      status: c.status,
      records: c.recordsRetrieved,
      earliestRecord: c.earliestRecord,
      latestRecord: c.latestRecord,
      retentionGap: c.retentionGapDetected,
      exhaustive: c.exhaustive,
      permissions: c.permissions,
      notes: c.notes,
    })),
    funnel: report.funnel,
    metricCompleteness: report.metrics.map((m) => ({ label: m.label, completeness: plainCompleteness(report, m) })),
  };
}

export function coverageText(c: ReturnType<typeof coverageSummary>): string {
  const rows = c.sources.map(
    (s) =>
      `- ${s.source}: ${s.status}, ${fmt(s.records)} records${s.retentionGap ? " (retention gap)" : ""}${s.exhaustive ? "" : " (search-based, lower bound)"}${s.notes.length ? ` — ${s.notes.join(" ")}` : ""}`,
  );
  return [`Data coverage for WorkWrapped ${c.periodLabel} (${c.mode} mode):`, ...rows, `Pipeline: ${fmt(c.funnel.rawRecords)} records → ${fmt(c.funnel.candidateEvents)} candidate events → ${fmt(c.funnel.highlights)} highlights.`].join("\n");
}

// ------------------------------------------------------------------ Adaptive Card fallback

/**
 * Adaptive Card (1.5) rendering of the summary, for channels that render cards but not MCP Apps
 * (e.g. a Copilot Studio topic or Teams bot). Carried in the result's `_meta`, not shown to the model.
 */
export function summaryAdaptiveCard(s: ReturnType<typeof reportSummary>, link: string) {
  const facts = s.headlineMetrics.slice(0, 4).map((m) => ({ title: m.label, value: m.valueLabel ?? fmt(m.value) }));
  return {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.5",
    body: [
      { type: "TextBlock", text: `${s.firstName}'s WorkWrapped ${s.periodLabel}`, weight: "Bolder", size: "Large", wrap: true },
      ...(s.yearSummary ? [{ type: "TextBlock", text: s.yearSummary, wrap: true, spacing: "Small" }] : []),
      ...(facts.length ? [{ type: "FactSet", facts }] : []),
      ...(s.topProjects.length
        ? [{ type: "TextBlock", text: `Top projects: ${s.topProjects.map((p) => `${p.name} (${p.sharePercent}%)`).join(", ")}`, wrap: true }]
        : []),
      ...(s.topAchievements.length
        ? [{ type: "TextBlock", text: s.topAchievements.slice(0, 3).map((a) => `- ${a.headline}`).join("\r"), wrap: true }]
        : []),
    ],
    actions: [{ type: "Action.OpenUrl", title: "Open WorkWrapped", url: link }],
  };
}
