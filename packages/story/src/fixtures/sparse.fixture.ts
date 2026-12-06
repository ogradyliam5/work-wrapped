/**
 * Sparse, hand-written report: a fictional Contoso employee ("Jordan Reilly") who only
 * granted mail and calendar. Teams chat and files were denied, Planner was unavailable,
 * and the calendar has a retention gap. Only a handful of events were detected.
 * The planner must still produce a coherent, shorter story.
 */
import type { CollaborationGraph } from "@workwrapped/schema";
import { byMonth, collaborator, coverage, event, evidenceFor, metric, project, theme } from "./builders";
import { StoryReportSchema, type StoryReport } from "./report.fixture";

const collaborators = [
  { id: "s-maeve", name: "Maeve Fitzgerald", first: "2026-01-07T09:00:00Z", last: "2026-12-12T09:00:00Z", direct: 140, mail: 96, chat: 0, meetings: 44, activeMonths: 11, strength: 0.82, isNew: false, community: "sc-plan" },
  { id: "s-arjun", name: "Arjun Mehta", first: "2026-01-12T09:00:00Z", last: "2026-11-28T09:00:00Z", direct: 92, mail: 60, chat: 0, meetings: 32, activeMonths: 9, strength: 0.64, isNew: false, community: "sc-plan" },
  { id: "s-claire", name: "Claire Dubois", first: "2026-02-03T09:00:00Z", last: "2026-12-01T09:00:00Z", direct: 61, mail: 41, chat: 0, meetings: 20, activeMonths: 8, strength: 0.5, isNew: false, community: "sc-suppliers" },
  { id: "s-patrick", name: "Patrick Quinn", first: "2026-01-20T09:00:00Z", last: "2026-10-14T09:00:00Z", direct: 44, mail: 30, chat: 0, meetings: 14, activeMonths: 6, strength: 0.38, isNew: false, community: "sc-suppliers" },
  { id: "s-nora", name: "Nora Lynch", first: "2026-03-09T09:00:00Z", last: "2026-09-30T09:00:00Z", direct: 18, mail: 12, chat: 0, meetings: 6, activeMonths: 3, strength: 0.17, isNew: false },
  { id: "s-tariq", name: "Tariq Aziz", first: "2026-06-02T09:00:00Z", last: "2026-12-08T09:00:00Z", direct: 26, mail: 18, chat: 0, meetings: 8, activeMonths: 5, strength: 0.22, isNew: true, community: "sc-suppliers" },
  { id: "s-elena", name: "Elena Petrova", first: "2026-09-15T09:00:00Z", last: "2026-12-10T09:00:00Z", direct: 11, mail: 8, chat: 0, meetings: 3, activeMonths: 3, strength: 0.1, isNew: true },
].map(collaborator);

const collaborationGraph: CollaborationGraph = {
  communities: [
    { id: "sc-plan", label: "Planning", memberIds: ["s-maeve", "s-arjun"] },
    { id: "sc-suppliers", label: "Supplier team", memberIds: ["s-claire", "s-patrick", "s-tariq"] },
  ],
  edges: [
    { source: "s-maeve", target: "s-arjun", weight: 0.8 },
    { source: "s-claire", target: "s-patrick", weight: 0.6 },
    { source: "s-tariq", target: "s-claire", weight: 0.4 },
  ],
};

const projects = [
  project({ id: "sp-planning", name: "Quarterly Planning", status: "inferred", monthly: [40, 30, 60, 50, 30, 70, 40, 20, 80, 60, 30, 20], share: 0.31, score: 0.7, keywords: ["quarterly plan", "forecast", "budget"], collaboratorIds: ["s-maeve", "s-arjun", "s-nora"] }),
  project({ id: "sp-suppliers", name: "Supplier Onboarding", status: "inferred", monthly: [0, 10, 20, 30, 50, 60, 40, 30, 20, 10, 10, 0], share: 0.22, score: 0.6, keywords: ["supplier", "onboarding", "contracts"], collaboratorIds: ["s-claire", "s-patrick", "s-tariq"] }),
];

const events = [
  event({ id: "se-approval", date: "2026-06-18T14:00:00Z", type: "approval", title: "Supplier onboarding process approved", projectId: "sp-suppliers", confidence: "likely", importance: 0.7, sources: ["mail-sent", "mail-received"] }),
  event({ id: "se-pack", date: "2026-09-29T16:00:00Z", type: "completion", title: "Q3 planning pack completed", projectId: "sp-planning", confidence: "possible", verification: "unverified", importance: 0.5, sources: ["mail-sent"] }),
  event({ id: "se-planned", date: "2026-11-02T10:00:00Z", type: "go-live", title: "Supplier portal go-live planned for spring", projectId: "sp-suppliers", assertion: "planned", confidence: "likely", importance: 0.9, sources: ["mail-received"] }),
];

const raw: StoryReport = {
  schemaVersion: "1.0.0",
  reportId: "rpt-jordan-2026",
  runId: "run-jordan-2026-a",
  version: 1,
  user: {
    id: "u-jordan",
    displayName: "Jordan Reilly",
    firstName: "Jordan",
    mail: "jordan.reilly@contoso.com",
    timeZone: "Europe/London",
    locale: "en-GB",
    homeDomains: ["contoso.com"],
  },
  period: { kind: "calendar-year", start: "2026-01-01", end: "2026-12-31", timeZone: "Europe/London", label: "2026" },
  mode: "analytics",
  providersApplied: ["analytics"],
  generatedAt: "2026-12-05T10:00:00Z",
  updatedAt: "2026-12-05T10:00:00Z",
  coverage: [
    coverage("mail-sent", "complete", 1204),
    coverage("mail-received", "complete", 5210),
    coverage("calendar", "partial", 286, { retentionGapDetected: true, earliestRecord: "2026-03-02T08:00:00Z", notes: ["Calendar history starts in March."] }),
    coverage("teams-chat", "denied", 0, { permissions: ["Chat.Read"] }),
    coverage("teams-channel", "not-requested", 0),
    coverage("files", "denied", 0, { permissions: ["Files.Read.All"] }),
    coverage("planner", "unavailable", 0),
    coverage("todo", "not-requested", 0),
    coverage("transcript", "not-requested", 0),
  ],
  metrics: [
    metric("mail.sent", "Emails sent", 1204, "count", "Emails you sent, excluding drafts and automated messages.", ["mail-sent"]),
    metric("mail.received", "Emails received", 5210, "count", "Emails delivered to your mailbox, excluding automated notifications.", ["mail-received"]),
    // Present but must be ignored: Teams chat access was denied.
    metric("chat.sent", "Chat messages sent", 120, "count", "Teams messages you sent in one-to-one and group chats.", ["teams-chat"], { completeness: "partial" }),
    metric("meetings.count", "Meetings", 286, "count", "Meetings on your calendar that weren't cancelled or declined, excluding all-day events.", ["calendar"], { completeness: "lower-bound" }),
    metric("meetings.hours", "Scheduled meeting hours", 231.5, "hours", "Total scheduled duration of those meetings: time on the calendar, not attendance.", ["calendar"], { completeness: "lower-bound" }),
    metric("meetings.recurringSeries", "Recurring series", 9, "count", "Distinct recurring meeting series with at least one occurrence this year.", ["calendar"], { completeness: "lower-bound" }),
    metric("collaborators.total", "Collaborators", 38, "people", "People you interacted with directly by email or in small meetings.", ["mail-sent", "mail-received", "calendar"], { provenance: "heuristic" }),
    metric("collaborators.new", "New collaborators", 2, "people", "People whose first direct interaction with you happened this year.", ["mail-sent", "mail-received", "calendar"], { provenance: "heuristic" }),
    metric("activity.byMonth", "Activity by month", 168, "count", "Emails you sent and meetings on your calendar, per month.", ["mail-sent", "calendar"], { breakdown: byMonth([96, 88, 140, 132, 120, 168, 110, 70, 150, 142, 128, 84]), valueLabel: "June", completeness: "lower-bound" }),
    metric("activity.byWeekday", "Activity by weekday", 402, "count", "The same activity, grouped by day of the week.", ["mail-sent", "calendar"], { breakdown: { "1": 340, "2": 402, "3": 388, "4": 330, "5": 150 }, valueLabel: "Tuesday", completeness: "lower-bound" }),
  ],
  collaborators,
  collaborationGraph,
  projects,
  themes: [
    theme("st-planning", "Planning & forecasting", ["forecast", "budget", "plan"], 0.42, "steady", [8, 6, 10, 9, 6, 12, 7, 4, 14, 11, 6, 4]),
    theme("st-suppliers", "Suppliers", ["supplier", "contract"], 0.3, "seasonal", [0, 2, 4, 6, 9, 11, 8, 6, 4, 2, 2, 0]),
  ],
  events,
  achievements: [],
  timeline: [],
  narrative: { projectStories: {}, lookingAhead: [] },
  evidence: evidenceFor(events, projects),
  appliedPatchIds: [],
  costs: [],
  funnel: { rawRecords: 6700, candidateEvents: 31, significantCandidates: 4, highlights: 2, researchCandidates: 1 },
};

export const sparseReport: StoryReport = StoryReportSchema.parse(raw);

export function cloneSparse(): StoryReport {
  return structuredClone(sparseReport);
}
