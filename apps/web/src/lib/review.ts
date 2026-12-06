import type { EventCandidate, WrappedReport } from "@workwrapped/schema";
import { replan } from "./replan";

/** User corrections are first-class provenance ("user"). Every edit bumps the report version. */

function bump(report: WrappedReport, next: Partial<WrappedReport>): WrappedReport {
  const providers = report.providersApplied.includes("user") ? report.providersApplied : [...report.providersApplied, "user" as const];
  return replan({ ...report, ...next, version: report.version + 1, providersApplied: providers, updatedAt: new Date().toISOString() });
}

export function setEventReview(report: WrappedReport, eventId: string, state: EventCandidate["reviewState"]): WrappedReport {
  return bump(report, {
    events: report.events.map((e) => (e.id === eventId ? { ...e, reviewState: state } : e)),
  });
}

export function editEvent(report: WrappedReport, eventId: string, changes: { title?: string; description?: string; personalContribution?: string }): WrappedReport {
  return bump(report, {
    events: report.events.map((e) => (e.id === eventId ? { ...e, ...changes, reviewState: "edited", provenance: "user" } : e)),
  });
}

/** The user chooses their defining achievement: it becomes rank 1 and is marked accepted. */
export function chooseDefiningAchievement(report: WrappedReport, eventId: string): WrappedReport {
  const event = report.events.find((e) => e.id === eventId);
  if (!event) return report;
  const others = report.achievements.filter((a) => a.eventId !== eventId);
  const existing = report.achievements.find((a) => a.eventId === eventId);
  const chosen = existing ?? { id: `ach_user_${eventId}`, eventId, rank: 1, category: "milestone" as const, headline: event.title, story: event.description, provenance: "user" as const };
  return bump(report, {
    events: report.events.map((e) => (e.id === eventId ? { ...e, reviewState: "accepted" } : e)),
    achievements: [{ ...chosen, rank: 1 }, ...others.map((a, i) => ({ ...a, rank: i + 2 }))],
  });
}

export function renameProject(report: WrappedReport, projectId: string, name: string): WrappedReport {
  return bump(report, {
    projects: report.projects.map((p) => (p.id === projectId ? { ...p, name, status: "confirmed", provenance: "user", aliases: [...new Set([...p.aliases, p.name])] } : p)),
  });
}

export function hideProject(report: WrappedReport, projectId: string, hidden: boolean): WrappedReport {
  return bump(report, {
    projects: report.projects.map((p) => (p.id === projectId ? { ...p, status: hidden ? "hidden" : "inferred" } : p)),
  });
}

export function mergeProjects(report: WrappedReport, sourceId: string, targetId: string): WrappedReport {
  const source = report.projects.find((p) => p.id === sourceId);
  const target = report.projects.find((p) => p.id === targetId);
  if (!source || !target || sourceId === targetId) return report;
  const months = { ...target.activityByMonth };
  for (const [m, v] of Object.entries(source.activityByMonth)) months[m] = (months[m] ?? 0) + v;
  return bump(report, {
    projects: report.projects.map((p) => {
      if (p.id === sourceId) return { ...p, status: "merged", mergedInto: targetId };
      if (p.id === targetId)
        return {
          ...p,
          provenance: "user",
          status: "confirmed",
          aliases: [...new Set([...p.aliases, source.name, ...source.aliases])],
          keywords: [...new Set([...p.keywords, ...source.keywords])].slice(0, 20),
          activityByMonth: months,
          totalActivity: p.totalActivity + source.totalActivity,
          share: Math.min(1, p.share + source.share),
          collaboratorIds: [...new Set([...p.collaboratorIds, ...source.collaboratorIds])],
          evidenceIds: [...new Set([...p.evidenceIds, ...source.evidenceIds])],
          firstActivity: p.firstActivity < source.firstActivity ? p.firstActivity : source.firstActivity,
          lastActivity: p.lastActivity > source.lastActivity ? p.lastActivity : source.lastActivity,
        };
      return p;
    }),
    events: report.events.map((e) => (e.projectId === sourceId ? { ...e, projectId: targetId } : e)),
  });
}
