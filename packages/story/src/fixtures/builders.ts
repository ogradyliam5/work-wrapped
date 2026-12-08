/**
 * Tiny helpers that keep the hand-written fixtures readable. They only fill in
 * boilerplate (defaults, scores, evidence records); every fact is written by hand
 * in the fixture files themselves.
 */
import type {
  Collaborator,
  EventCandidate,
  Evidence,
  Metric,
  Project,
  SourceCoverage,
  SourceType,
  Theme,
} from "@workwrapped/schema";

export const PERIOD_2026 = { start: "2026-01-01", end: "2026-12-31" } as const;

export const MONTHS_2026 = [
  "2026-01",
  "2026-02",
  "2026-03",
  "2026-04",
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
  "2026-10",
  "2026-11",
  "2026-12",
] as const;

/** Build a YYYY-MM -> value record from 12 monthly values (Jan..Dec 2026). */
export function byMonth(values: readonly number[]): Record<string, number> {
  const out: Record<string, number> = {};
  MONTHS_2026.forEach((m, i) => {
    const v = values[i] ?? 0;
    if (v > 0) out[m] = v;
  });
  return out;
}

export function coverage(
  source: SourceType,
  status: SourceCoverage["status"],
  recordsRetrieved: number,
  extra: Partial<SourceCoverage> = {},
): SourceCoverage {
  return {
    source,
    status,
    recordsRetrieved,
    retentionGapDetected: false,
    permissions: [],
    exhaustive: true,
    notes: [],
    ...extra,
  };
}

export function metric(
  id: string,
  label: string,
  value: number,
  unit: Metric["unit"],
  definition: string,
  sources: SourceType[],
  extra: Partial<Metric> = {},
): Metric {
  return {
    id,
    label,
    value,
    unit,
    definition,
    period: { ...PERIOD_2026 },
    sources,
    calculation: extra.calculation ?? `analytics:${id}`,
    provenance: "deterministic",
    completeness: "complete",
    ...extra,
  };
}

export interface CollaboratorRow {
  id: string;
  name: string;
  domain?: string;
  first: string; // ISO date-time
  last: string;
  direct: number;
  mail: number;
  chat: number;
  meetings: number;
  activeMonths: number;
  strength: number;
  isNew: boolean;
  community?: string;
  projects?: string[];
}

export function collaborator(r: CollaboratorRow): Collaborator {
  const domain = r.domain ?? "contoso.com";
  const email = `${r.name.toLowerCase().replace(/[^a-z]+/g, ".")}@${domain}`;
  const span = Math.round((Date.parse(r.last) - Date.parse(r.first)) / 86_400_000);
  return {
    id: r.id,
    displayName: r.name,
    email,
    isExternal: domain !== "contoso.com",
    firstInteraction: r.first,
    lastInteraction: r.last,
    directInteractions: r.direct,
    channels: { mail: r.mail, chat: r.chat, meetings: r.meetings, channel: 0, files: 0 },
    activeMonths: r.activeMonths,
    spanDays: span,
    strength: r.strength,
    isNew: r.isNew,
    communityId: r.community,
    projectIds: r.projects ?? [],
  };
}

export interface ProjectRow {
  id: string;
  name: string;
  status: Project["status"];
  mergedInto?: string;
  monthly: number[];
  share: number;
  score: number;
  keywords: string[];
  collaboratorIds: string[];
  summary?: string;
}

export function project(r: ProjectRow): Project {
  const activityByMonth = byMonth(r.monthly);
  const months = Object.keys(activityByMonth).sort();
  const total = r.monthly.reduce((a, b) => a + b, 0);
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    mergedInto: r.mergedInto,
    provenance: r.status === "confirmed" ? "user" : "heuristic",
    aliases: [],
    keywords: r.keywords,
    codes: [],
    firstActivity: `${months[0] ?? "2026-01"}-03T09:00:00Z`,
    lastActivity: `${months[months.length - 1] ?? "2026-12"}-20T17:00:00Z`,
    activityByMonth,
    totalActivity: total,
    share: r.share,
    collaboratorIds: r.collaboratorIds,
    evidenceIds: [`ev-${r.id}-1`, `ev-${r.id}-2`],
    signals: { subjects: Math.round(total / 40), meetingSeries: 2, channels: 1, files: Math.round(total / 120), tasks: 3, chats: 4 },
    score: r.score,
    summary: r.summary,
  };
}

export function theme(id: string, label: string, keywords: string[], weight: number, trend: Theme["trend"], monthly: number[]): Theme {
  return { id, label, keywords, weight, trend, byMonth: byMonth(monthly), provenance: "heuristic" };
}

export interface EventRow {
  id: string;
  date: string;
  type: EventCandidate["type"];
  title: string;
  description?: string;
  projectId?: string;
  assertion?: EventCandidate["assertion"];
  contribution?: EventCandidate["contribution"];
  confidence?: EventCandidate["confidence"];
  verification?: EventCandidate["verification"];
  reviewState?: EventCandidate["reviewState"];
  importance: number;
  uniqueness?: number;
  documentedOutcome?: string;
  businessImpact?: string;
  personalContribution?: string;
  quantities?: EventCandidate["quantities"];
  sources?: SourceType[];
  provenance?: EventCandidate["provenance"];
  evidence?: number;
}

export function event(r: EventRow): EventCandidate {
  const n = r.evidence ?? 2;
  const evidenceIds = Array.from({ length: n }, (_, i) => `ev-${r.id}-${i + 1}`);
  const imp = r.importance;
  return {
    id: r.id,
    date: r.date,
    month: r.date.slice(0, 7),
    projectId: r.projectId,
    type: r.type,
    title: r.title,
    description: r.description ?? `${r.title}.`,
    assertion: r.assertion ?? "completed",
    contribution: r.contribution ?? "contributed",
    personalContribution: r.personalContribution,
    documentedOutcome: r.documentedOutcome,
    businessImpact: r.businessImpact,
    quantities: r.quantities ?? [],
    evidenceIds,
    sourceTypes: r.sources ?? ["mail-sent", "teams-chat"],
    scores: {
      milestone: imp,
      contribution: r.contribution === "led" ? 0.9 : 0.6,
      corroboration: 0.7,
      projectRelevance: r.projectId ? 0.8 : 0.3,
      quantitative: r.quantities?.length ? 0.8 : 0.1,
      uniqueness: r.uniqueness ?? 0.4,
      total: imp,
    },
    importance: imp,
    confidence: r.confidence ?? "likely",
    verification: r.verification ?? "corroborated",
    provider: "analytics",
    provenance: r.provenance ?? "heuristic",
    uncertainties: [],
    reviewState: r.reviewState ?? "pending",
    clusterKey: `ck-${r.id}`,
    researchCandidate: false,
    signals: [],
  };
}

/** Evidence records for every evidence id referenced by events and projects. */
export function evidenceFor(
  events: EventCandidate[],
  projects: Project[],
  excerpts: Record<string, string> = {},
): Evidence[] {
  const out: Evidence[] = [];
  for (const e of events) {
    e.evidenceIds.forEach((id, i) => {
      out.push({
        id,
        sourceType: e.sourceTypes[i % Math.max(1, e.sourceTypes.length)] ?? "mail-sent",
        sourceId: `graph-${id}`,
        title: e.title,
        authorRelationship: i === 0 ? "recipient" : "authored",
        occurredAt: e.date,
        excerpt: excerpts[id],
        accessStatus: "accessible",
        lastVerifiedAt: "2026-12-05T09:00:00Z",
        provider: "analytics",
      });
    });
  }
  for (const p of projects) {
    for (const id of p.evidenceIds) {
      out.push({
        id,
        sourceType: "mail-sent",
        sourceId: `graph-${id}`,
        title: p.name,
        authorRelationship: "authored",
        occurredAt: p.firstActivity,
        accessStatus: "accessible",
        lastVerifiedAt: "2026-12-05T09:00:00Z",
        provider: "analytics",
      });
    }
  }
  return out;
}

/** A copy of a report with a different reporting period (time zone kept). */
export function withPeriod<R extends { period: { timeZone: string } }>(report: R, period: { kind: "calendar-year" | "rolling-12-months" | "custom"; start: string; end: string; label: string; name?: string }): R {
  return { ...structuredClone(report), period: { ...period, timeZone: report.period.timeZone } };
}
