import { type EventCandidate, type Evidence, WrappedReport } from "@workwrapped/schema";

const VERIFIED = "2026-12-01T00:00:00.000Z";

export const EVIDENCE: Evidence[] = [
  { id: "ev-mail-1", sourceType: "mail-sent", sourceId: "AAMk-1", title: "Atlas is live!", authorRelationship: "authored", occurredAt: "2026-03-30T08:15:00.000Z", link: "https://outlook.office365.com/owa/?ItemID=AAMk-1", excerpt: "Atlas went live at 07:00; 1,200 users migrated with zero downtime.", accessStatus: "accessible", lastVerifiedAt: VERIFIED, provider: "analytics" },
  { id: "ev-chat-1", sourceType: "teams-chat", sourceId: "1616964509832", title: "Atlas squad", authorRelationship: "authored", occurredAt: "2026-03-30T09:00:00.000Z", excerpt: "Cut-over done, thanks all", accessStatus: "accessible", lastVerifiedAt: VERIFIED, provider: "analytics" },
  { id: "ev-file-1", sourceType: "files", sourceId: "f1", title: "Beacon business case.docx", authorRelationship: "created", occurredAt: "2026-06-10T10:00:00.000Z", link: "https://contoso.sharepoint.com/sites/Beacon/Shared%20Documents/Beacon%20business%20case.docx", excerpt: "Requesting approval for Beacon phase 2 (budget 250k).", accessStatus: "accessible", lastVerifiedAt: VERIFIED, provider: "analytics" },
  { id: "ev-mail-2", sourceType: "mail-received", sourceId: "AAMk-2", title: "RE: Beacon phase 2", authorRelationship: "recipient", occurredAt: "2026-06-20T14:00:00.000Z", excerpt: "Board approved Beacon phase 2 in principle.", accessStatus: "accessible", lastVerifiedAt: VERIFIED, provider: "analytics" },
  { id: "ev-meet-1", sourceType: "calendar", sourceId: "AAMkE-1", title: "Customer workshop – Northwind", authorRelationship: "organiser", occurredAt: "2026-09-15T13:00:00.000Z", accessStatus: "accessible", lastVerifiedAt: VERIFIED, provider: "analytics" },
  { id: "ev-chat-2", sourceType: "teams-chat", sourceId: "1700000000000", title: "Kudos", authorRelationship: "mentioned", occurredAt: "2026-11-02T11:00:00.000Z", excerpt: "Great job on the Northwind workshop Megan!", accessStatus: "accessible", lastVerifiedAt: VERIFIED, provider: "analytics" },
];

const scores = (total: number) => ({ milestone: 0.8, contribution: 0.7, corroboration: 0.5, projectRelevance: 0.8, quantitative: 0.6, uniqueness: 0.5, total });

function event(e: Partial<EventCandidate> & Pick<EventCandidate, "id" | "date" | "title" | "evidenceIds">): EventCandidate {
  return {
    month: e.date.slice(0, 7),
    type: "other",
    description: e.title,
    assertion: "completed",
    contribution: "contributed",
    quantities: [],
    sourceTypes: [],
    scores: scores(e.importance ?? 0.5),
    importance: 0.5,
    confidence: "possible",
    verification: "unverified",
    provider: "analytics",
    provenance: "heuristic",
    uncertainties: [],
    reviewState: "pending",
    clusterKey: e.id,
    researchCandidate: false,
    signals: [],
    ...e,
  };
}

export function makeReport(overrides: Partial<WrappedReport> = {}): WrappedReport {
  return WrappedReport.parse({
    schemaVersion: "1.0.0",
    reportId: "rep-2026",
    runId: "run-1",
    version: 2,
    user: { id: "u1", displayName: "Megan Bowen", firstName: "Megan", mail: "MeganB@contoso.com", timeZone: "Europe/Dublin", locale: "en-GB", homeDomains: ["contoso.com"] },
    period: { kind: "calendar-year", start: "2026-01-01", end: "2026-12-31", timeZone: "Europe/Dublin", label: "2026" },
    mode: "analytics",
    providersApplied: ["analytics"],
    generatedAt: "2026-12-05T10:00:00.000Z",
    updatedAt: "2026-12-05T10:00:00.000Z",
    coverage: [],
    metrics: [],
    collaborators: [],
    collaborationGraph: { edges: [], communities: [] },
    projects: [
      { id: "p-atlas", name: "Atlas", status: "confirmed", provenance: "heuristic", firstActivity: "2026-01-10T00:00:00Z", lastActivity: "2026-04-01T00:00:00Z", activityByMonth: { "2026-03": 40 }, totalActivity: 120, share: 0.4, signals: {}, score: 0.9 },
      { id: "p-beacon", name: "Beacon", status: "inferred", provenance: "heuristic", firstActivity: "2026-05-01T00:00:00Z", lastActivity: "2026-08-01T00:00:00Z", activityByMonth: { "2026-06": 25 }, totalActivity: 60, share: 0.2, signals: {}, score: 0.6 },
    ],
    themes: [],
    events: [
      event({ id: "e-atlas", date: "2026-03-30T08:15:00.000Z", title: "Atlas go-live", type: "go-live", projectId: "p-atlas", evidenceIds: ["ev-mail-1", "ev-chat-1"], sourceTypes: ["mail-sent", "teams-chat"], importance: 0.92, confidence: "likely", verification: "corroborated", contribution: "led" }),
      event({ id: "e-beacon", date: "2026-06-20T14:00:00.000Z", title: "Beacon phase 2 approved", type: "approval", projectId: "p-beacon", evidenceIds: ["ev-file-1", "ev-mail-2"], sourceTypes: ["files", "mail-received"], importance: 0.8, researchCandidate: true }),
      event({ id: "e-workshop", date: "2026-09-15T13:00:00.000Z", title: "Northwind customer workshop", type: "customer-feedback", evidenceIds: ["ev-meet-1"], sourceTypes: ["calendar"], importance: 0.6, confidence: "unverified", researchCandidate: true }),
      event({ id: "e-kudos", date: "2026-11-02T11:00:00.000Z", title: "Kudos for workshop", type: "recognition", evidenceIds: ["ev-chat-2"], sourceTypes: ["teams-chat"], importance: 0.4, confidence: "unverified" }),
      event({ id: "e-hidden", date: "2026-02-01T10:00:00.000Z", title: "Hidden thing", evidenceIds: ["ev-chat-2"], importance: 0.99, confidence: "unverified", reviewState: "hidden" }),
    ],
    achievements: [],
    timeline: [],
    narrative: {},
    evidence: EVIDENCE,
    slides: [],
    funnel: { rawRecords: 1000, candidateEvents: 5, significantCandidates: 4, highlights: 2, researchCandidates: 2 },
    ...overrides,
  });
}

/** Untyped on purpose: tests feed deliberately invalid patches through it. */
export function patchFor(report: WrappedReport, rest: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: "1.0.0",
    patchId: "patch-1",
    reportId: report.reportId,
    basedOnVersion: report.version,
    provider: "copilot-chat-api",
    createdAt: "2026-12-06T09:00:00.000Z",
    operations: [],
    ...rest,
  };
}

export function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}
