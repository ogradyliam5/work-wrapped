/**
 * Rich, hand-written report for a fictional persona: Niamh Byrne, a solutions lead at
 * Contoso (fictional), reporting period 2026. Analytics-only mode (no AI narrative), with
 * every scene type supportable. It deliberately also contains events that must NEVER be
 * shown (planned, negated, contradicted, rejected, disputed, hidden, on a hidden project).
 */
import { WrappedReport } from "@workwrapped/schema";
import type { Achievement, CollaborationGraph, TimelineEntry } from "@workwrapped/schema";
import {
  byMonth,
  collaborator,
  coverage,
  event,
  evidenceFor,
  metric,
  project,
  theme,
} from "./builders";

export type StoryReport = Omit<WrappedReport, "slides">;
export const StoryReportSchema = WrappedReport.omit({ slides: true });

const collaborators = [
  // Sustained colleagues (core of the year)
  { id: "c-aoife", name: "Aoife Kelly", first: "2026-01-05T09:12:00Z", last: "2026-12-18T15:40:00Z", direct: 412, mail: 120, chat: 230, meetings: 62, activeMonths: 12, strength: 0.94, isNew: false, community: "com-atlas", projects: ["p-atlas"] },
  { id: "c-tomas", name: "Tomás Ryan", first: "2026-01-06T10:00:00Z", last: "2026-12-16T11:20:00Z", direct: 356, mail: 98, chat: 201, meetings: 57, activeMonths: 12, strength: 0.89, isNew: false, community: "com-atlas", projects: ["p-atlas", "p-harbour"] },
  { id: "c-priya", name: "Priya Raman", first: "2026-01-08T08:30:00Z", last: "2026-12-11T16:05:00Z", direct: 288, mail: 140, chat: 102, meetings: 46, activeMonths: 11, strength: 0.81, isNew: false, community: "com-finance", projects: ["p-close"] },
  { id: "c-marcus", name: "Marcus Webb", first: "2026-01-12T13:00:00Z", last: "2026-11-27T09:45:00Z", direct: 241, mail: 66, chat: 140, meetings: 35, activeMonths: 10, strength: 0.74, isNew: false, community: "com-platform", projects: ["p-harbour"] },
  { id: "c-sofia", name: "Sofia Lindqvist", first: "2026-01-14T10:30:00Z", last: "2026-12-09T14:10:00Z", direct: 203, mail: 51, chat: 118, meetings: 34, activeMonths: 10, strength: 0.7, isNew: false, community: "com-customers", projects: ["p-onboard"] },
  { id: "c-chidi", name: "Chidi Okafor", first: "2026-01-20T09:00:00Z", last: "2026-12-02T10:00:00Z", direct: 176, mail: 40, chat: 104, meetings: 32, activeMonths: 9, strength: 0.66, isNew: false, community: "com-platform", projects: ["p-harbour", "p-atlas"] },
  { id: "c-hannah", name: "Hannah Brennan", first: "2026-02-02T11:00:00Z", last: "2026-12-14T12:00:00Z", direct: 150, mail: 62, chat: 60, meetings: 28, activeMonths: 9, strength: 0.6, isNew: false, community: "com-finance", projects: ["p-close"] },
  { id: "c-luca", name: "Luca Moretti", first: "2026-01-22T15:00:00Z", last: "2026-10-30T16:00:00Z", direct: 121, mail: 30, chat: 70, meetings: 21, activeMonths: 8, strength: 0.52, isNew: false, community: "com-atlas", projects: ["p-atlas"] },
  { id: "c-grace", name: "Grace Nolan", first: "2026-01-09T09:30:00Z", last: "2026-12-04T09:30:00Z", direct: 98, mail: 44, chat: 30, meetings: 24, activeMonths: 7, strength: 0.47, isNew: false, community: "com-customers", projects: ["p-onboard"] },
  { id: "c-owen", name: "Owen Gallagher", first: "2026-03-02T10:00:00Z", last: "2026-09-25T10:00:00Z", direct: 64, mail: 22, chat: 30, meetings: 12, activeMonths: 5, strength: 0.33, isNew: false, community: "com-atlas", projects: ["p-atlas"] },
  { id: "c-ciaran", name: "Ciarán Doyle", first: "2026-02-10T10:00:00Z", last: "2026-07-14T10:00:00Z", direct: 41, mail: 20, chat: 12, meetings: 9, activeMonths: 4, strength: 0.24, isNew: false, community: "com-finance", projects: ["p-close"] },
  { id: "c-roisin", name: "Róisín Walsh", first: "2026-04-01T10:00:00Z", last: "2026-11-03T10:00:00Z", direct: 37, mail: 15, chat: 14, meetings: 8, activeMonths: 4, strength: 0.21, isNew: false, community: "com-platform" },
  { id: "c-sinead", name: "Sinéad Murphy", first: "2026-05-11T10:00:00Z", last: "2026-08-21T10:00:00Z", direct: 22, mail: 10, chat: 8, meetings: 4, activeMonths: 3, strength: 0.15, isNew: false, community: "com-customers" },
  // New this year
  { id: "c-diego", name: "Diego Alvarez", first: "2026-03-04T10:00:00Z", last: "2026-12-10T10:00:00Z", direct: 132, mail: 30, chat: 82, meetings: 20, activeMonths: 9, strength: 0.58, isNew: true, community: "com-platform", projects: ["p-harbour"] },
  { id: "c-mei", name: "Mei Chen", first: "2026-04-15T10:00:00Z", last: "2026-12-12T10:00:00Z", direct: 96, mail: 26, chat: 54, meetings: 16, activeMonths: 8, strength: 0.46, isNew: true, community: "com-platform", projects: ["p-harbour"] },
  { id: "c-fatima", name: "Fatima Haddad", first: "2026-05-06T10:00:00Z", last: "2026-11-20T10:00:00Z", direct: 71, mail: 31, chat: 28, meetings: 12, activeMonths: 7, strength: 0.38, isNew: true, community: "com-customers", projects: ["p-onboard"] },
  { id: "c-ingrid", name: "Ingrid Sørensen", first: "2026-06-03T10:00:00Z", last: "2026-12-01T10:00:00Z", direct: 55, mail: 18, chat: 27, meetings: 10, activeMonths: 6, strength: 0.31, isNew: true, community: "com-atlas" },
  { id: "c-kwame", name: "Kwame Mensah", first: "2026-07-07T10:00:00Z", last: "2026-12-15T10:00:00Z", direct: 49, mail: 12, chat: 29, meetings: 8, activeMonths: 6, strength: 0.28, isNew: true, community: "com-platform", projects: ["p-harbour"] },
  { id: "c-jonas", name: "Jonas Becker", first: "2026-08-18T10:00:00Z", last: "2026-12-03T10:00:00Z", direct: 33, mail: 9, chat: 18, meetings: 6, activeMonths: 5, strength: 0.2, isNew: true, community: "com-finance" },
  { id: "c-amara", name: "Amara Nwosu", first: "2026-09-01T10:00:00Z", last: "2026-12-17T10:00:00Z", direct: 29, mail: 8, chat: 15, meetings: 6, activeMonths: 4, strength: 0.18, isNew: true, community: "com-customers" },
  { id: "c-ethan", name: "Ethan Clarke", domain: "fabrikam.example", first: "2026-02-16T10:00:00Z", last: "2026-12-08T10:00:00Z", direct: 58, mail: 44, chat: 0, meetings: 14, activeMonths: 7, strength: 0.3, isNew: true, community: "com-customers", projects: ["p-onboard"] },
  { id: "c-yuki", name: "Yuki Tanaka", domain: "fabrikam.example", first: "2026-10-05T10:00:00Z", last: "2026-12-11T10:00:00Z", direct: 18, mail: 12, chat: 0, meetings: 6, activeMonths: 3, strength: 0.12, isNew: true, community: "com-platform", projects: ["p-harbour"] },
  { id: "c-rafael", name: "Rafael Costa", first: "2026-10-20T10:00:00Z", last: "2026-12-16T10:00:00Z", direct: 21, mail: 6, chat: 12, meetings: 3, activeMonths: 3, strength: 0.11, isNew: true, community: "com-platform", projects: ["p-harbour"] },
  { id: "c-lena", name: "Lena Novak", first: "2026-11-09T10:00:00Z", last: "2026-12-18T10:00:00Z", direct: 12, mail: 4, chat: 7, meetings: 1, activeMonths: 2, strength: 0.07, isNew: true, community: "com-finance" },
].map(collaborator);

const collaborationGraph: CollaborationGraph = {
  communities: [
    { id: "com-atlas", label: "Atlas core team", memberIds: ["c-aoife", "c-tomas", "c-luca", "c-owen", "c-ingrid"] },
    { id: "com-finance", label: "Finance partners", memberIds: ["c-priya", "c-hannah", "c-ciaran", "c-jonas", "c-lena"] },
    { id: "com-platform", label: "Platform guild", memberIds: ["c-marcus", "c-chidi", "c-roisin", "c-diego", "c-mei", "c-kwame", "c-yuki", "c-rafael"] },
    { id: "com-customers", label: "Customer success", memberIds: ["c-sofia", "c-grace", "c-sinead", "c-fatima", "c-amara", "c-ethan"] },
  ],
  edges: [
    { source: "c-aoife", target: "c-tomas", weight: 0.9 },
    { source: "c-aoife", target: "c-luca", weight: 0.6 },
    { source: "c-tomas", target: "c-luca", weight: 0.5 },
    { source: "c-aoife", target: "c-owen", weight: 0.3 },
    { source: "c-ingrid", target: "c-aoife", weight: 0.3 },
    { source: "c-priya", target: "c-hannah", weight: 0.8 },
    { source: "c-priya", target: "c-ciaran", weight: 0.4 },
    { source: "c-hannah", target: "c-jonas", weight: 0.3 },
    { source: "c-lena", target: "c-priya", weight: 0.2 },
    { source: "c-marcus", target: "c-chidi", weight: 0.8 },
    { source: "c-marcus", target: "c-diego", weight: 0.7 },
    { source: "c-diego", target: "c-mei", weight: 0.6 },
    { source: "c-chidi", target: "c-kwame", weight: 0.4 },
    { source: "c-mei", target: "c-yuki", weight: 0.3 },
    { source: "c-rafael", target: "c-diego", weight: 0.3 },
    { source: "c-roisin", target: "c-marcus", weight: 0.3 },
    { source: "c-sofia", target: "c-grace", weight: 0.7 },
    { source: "c-sofia", target: "c-fatima", weight: 0.5 },
    { source: "c-ethan", target: "c-sofia", weight: 0.5 },
    { source: "c-amara", target: "c-grace", weight: 0.3 },
    { source: "c-sinead", target: "c-grace", weight: 0.2 },
    // bridges
    { source: "c-tomas", target: "c-marcus", weight: 0.5 },
    { source: "c-chidi", target: "c-aoife", weight: 0.4 },
    { source: "c-priya", target: "c-tomas", weight: 0.3 },
    { source: "c-sofia", target: "c-aoife", weight: 0.3 },
  ],
};

const projects = [
  project({ id: "p-atlas", name: "Project Atlas", status: "confirmed", monthly: [310, 360, 520, 540, 610, 720, 380, 220, 300, 330, 260, 180], share: 0.34, score: 0.93, keywords: ["atlas", "cutover", "cloud", "migration", "regional offices", "go-live"], collaboratorIds: ["c-aoife", "c-tomas", "c-luca", "c-owen", "c-chidi", "c-ingrid", "c-sofia", "c-priya"] }),
  project({ id: "p-atlas-pilot", name: "Atlas Pilot", status: "merged", mergedInto: "p-atlas", monthly: [180, 240, 120, 0, 0, 0, 0, 0, 0, 0, 0, 0], share: 0.04, score: 0.4, keywords: ["pilot", "cork"], collaboratorIds: ["c-aoife", "c-luca", "c-grace"] }),
  project({ id: "p-harbour", name: "Harbour Data Platform", status: "inferred", monthly: [60, 70, 90, 110, 120, 150, 140, 120, 260, 420, 460, 380], share: 0.18, score: 0.81, keywords: ["harbour", "pipeline", "data platform", "ingestion"], collaboratorIds: ["c-marcus", "c-chidi", "c-diego", "c-mei", "c-kwame", "c-tomas", "c-yuki", "c-rafael"] }),
  project({ id: "p-close", name: "Finance Close Automation", status: "inferred", monthly: [120, 160, 210, 260, 170, 120, 180, 210, 110, 90, 60, 40], share: 0.14, score: 0.72, keywords: ["month-end", "close", "reconciliation", "automation"], collaboratorIds: ["c-priya", "c-hannah", "c-ciaran", "c-jonas"] }),
  project({ id: "p-onboard", name: "Customer Onboarding Revamp", status: "confirmed", monthly: [0, 0, 40, 80, 120, 150, 160, 140, 210, 170, 120, 60], share: 0.11, score: 0.66, keywords: ["onboarding", "customer journey", "welcome flow"], collaboratorIds: ["c-sofia", "c-grace", "c-fatima", "c-ethan"] }),
  project({ id: "p-vendor", name: "Vendor Review", status: "hidden", monthly: [0, 0, 0, 60, 80, 90, 40, 0, 0, 0, 0, 0], share: 0.06, score: 0.5, keywords: ["vendor", "shortlist"], collaboratorIds: ["c-ciaran"] }),
  project({ id: "p-grads", name: "Graduate Hiring 2026", status: "inferred", monthly: [0, 30, 60, 70, 40, 0, 0, 0, 30, 60, 50, 0], share: 0.05, score: 0.38, keywords: ["graduates", "interviews", "hiring"], collaboratorIds: ["c-hannah", "c-grace"] }),
];

const themes = [
  theme("t-cloud", "Cloud migration", ["cloud", "migration", "cutover"], 0.27, "steady", [40, 44, 50, 52, 60, 64, 40, 30, 34, 36, 30, 20]),
  theme("t-data", "Data quality", ["data", "pipeline", "duplicates", "lineage"], 0.18, "rising", [8, 10, 12, 14, 16, 20, 22, 20, 30, 44, 50, 46]),
  theme("t-automation", "Automation", ["automation", "workflow", "scripts"], 0.15, "rising", [6, 8, 12, 16, 14, 12, 18, 22, 24, 30, 34, 28]),
  theme("t-onboarding", "Customer onboarding", ["onboarding", "customers", "welcome"], 0.12, "steady", [0, 0, 8, 12, 16, 20, 22, 18, 26, 22, 16, 8]),
  theme("t-security", "Security & compliance", ["security", "compliance", "audit"], 0.1, "fading", [26, 24, 22, 18, 16, 12, 10, 8, 6, 6, 4, 4]),
  theme("t-architecture", "Architecture decisions", ["architecture", "design", "integration"], 0.09, "steady", [14, 12, 18, 10, 12, 8, 6, 6, 10, 12, 8, 6]),
  theme("t-hiring", "Hiring", ["interviews", "graduates", "hiring"], 0.06, "seasonal", [0, 6, 12, 14, 8, 0, 0, 0, 6, 12, 10, 0]),
];

const events = [
  // ---- Eligible, celebratory moments ----
  event({ id: "e-atlas-golive", date: "2026-06-14T18:30:00Z", type: "go-live", title: "Project Atlas went live", projectId: "p-atlas", contribution: "led", confidence: "confirmed", verification: "verified", importance: 0.96, documentedOutcome: "All 14 regional offices moved onto the new platform in a single weekend cutover.", sources: ["mail-sent", "teams-chat", "calendar"], evidence: 3 }),
  event({ id: "e-atlas-pilot", date: "2026-02-20T12:00:00Z", type: "launch", title: "Atlas pilot launched with the Cork office", projectId: "p-atlas-pilot", contribution: "contributed", confidence: "likely", importance: 0.78 }),
  event({ id: "e-arch-signoff", date: "2026-03-12T15:00:00Z", type: "sign-off", title: "Atlas target architecture signed off", projectId: "p-atlas", contribution: "led", confidence: "confirmed", verification: "verified", importance: 0.74 }),
  event({ id: "e-close-phase1", date: "2026-04-30T16:00:00Z", type: "completion", title: "Finance close automation phase one completed", projectId: "p-close", confidence: "likely", importance: 0.7 }),
  event({ id: "e-onboard-flow", date: "2026-09-03T10:00:00Z", type: "delivery-milestone", title: "New customer onboarding flow delivered", projectId: "p-onboard", contribution: "led", confidence: "likely", importance: 0.75 }),
  event({ id: "e-harbour-deploy", date: "2026-10-08T07:45:00Z", type: "deployment", title: "Harbour data pipeline deployed to production", projectId: "p-harbour", confidence: "confirmed", verification: "verified", importance: 0.84 }),
  event({ id: "e-harbour-contract", date: "2026-12-03T14:00:00Z", type: "contract-award", title: "Harbour phase two contract awarded", projectId: "p-harbour", confidence: "likely", importance: 0.69 }),
  event({ id: "e-decision-events", date: "2026-01-28T11:00:00Z", type: "decision", title: "Chose event-driven integration for Harbour", projectId: "p-harbour", confidence: "likely", importance: 0.6 }),
  event({ id: "e-decision-sso", date: "2026-05-06T11:00:00Z", type: "decision", title: "Agreed the single sign-on approach for Atlas", projectId: "p-atlas", confidence: "possible", verification: "unverified", importance: 0.5 }),
  event({ id: "e-issue-recon", date: "2026-07-22T09:00:00Z", type: "issue-resolution", title: "Resolved month-end reconciliation failures", projectId: "p-close", contribution: "led", confidence: "confirmed", verification: "verified", importance: 0.73 }),
  event({ id: "e-issue-dupes", date: "2026-11-04T09:00:00Z", type: "issue-resolution", title: "Fixed the Harbour duplicate-record bug", projectId: "p-harbour", confidence: "likely", importance: 0.61 }),
  event({ id: "e-issue-login", date: "2026-06-16T08:00:00Z", type: "issue-resolution", title: "Stabilised Atlas sign-in after go-live", projectId: "p-atlas", confidence: "possible", verification: "unverified", importance: 0.55 }),
  event({ id: "e-impact-close", date: "2026-08-19T10:00:00Z", type: "quantified-improvement", title: "Month-end close shortened", projectId: "p-close", confidence: "likely", importance: 0.77, documentedOutcome: "Finance confirmed the close now finishes in 5 working days instead of 8.", quantities: [{ value: 3, unit: "working days", text: "Month-end close cut from 8 to 5 working days" }] }),
  event({ id: "e-impact-onboard", date: "2026-11-20T10:00:00Z", type: "business-outcome", title: "Onboarding time halved for new customers", projectId: "p-onboard", confidence: "possible", verification: "unverified", importance: 0.66, quantities: [{ value: 50, unit: "%", text: "Average onboarding time down 50%" }] }),
  event({ id: "e-recog-cio", date: "2026-06-20T09:00:00Z", type: "recognition", title: "Thanked by the CIO for the Atlas cutover", projectId: "p-atlas", confidence: "likely", importance: 0.7 }),
  event({ id: "e-recog-customer", date: "2026-10-02T13:00:00Z", type: "customer-feedback", title: "A customer praised the new onboarding experience", projectId: "p-onboard", confidence: "possible", verification: "unverified", importance: 0.58 }),
  event({ id: "e-growth-cert", date: "2026-03-27T16:00:00Z", type: "certification", title: "Earned a cloud architecture certification", contribution: "led", confidence: "confirmed", verification: "verified", importance: 0.65 }),
  event({ id: "e-growth-lead", date: "2026-09-15T09:00:00Z", type: "new-responsibility", title: "Became technical lead for Harbour", projectId: "p-harbour", contribution: "led", confidence: "likely", importance: 0.68 }),
  event({ id: "e-hackday", date: "2026-08-07T10:00:00Z", type: "other", title: "Ran the office's first accessibility hack day", contribution: "led", confidence: "likely", importance: 0.6, uniqueness: 0.92 }),

  // ---- Must never appear ----
  event({ id: "e-bad-planned", date: "2026-11-28T10:00:00Z", type: "go-live", title: "Harbour go-live planned for February", projectId: "p-harbour", assertion: "planned", confidence: "likely", importance: 0.97 }),
  event({ id: "e-bad-negated", date: "2026-05-15T10:00:00Z", type: "launch", title: "Partner portal launch did not go ahead", assertion: "negated", confidence: "likely", importance: 0.9 }),
  event({ id: "e-bad-contradicted", date: "2026-09-30T10:00:00Z", type: "completion", title: "Data centre exit completed", confidence: "contradicted", importance: 0.91 }),
  event({ id: "e-bad-rejected", date: "2026-10-12T10:00:00Z", type: "savings", title: "Saved two million in licensing", verification: "rejected", confidence: "likely", importance: 0.95, quantities: [{ value: 2_000_000, unit: "EUR", text: "€2m saved" }] }),
  event({ id: "e-bad-disputed", date: "2026-07-01T10:00:00Z", type: "approval", title: "Budget approved for Atlas phase three", projectId: "p-atlas", verification: "disputed", confidence: "likely", importance: 0.88 }),
  event({ id: "e-bad-hidden", date: "2026-04-10T10:00:00Z", type: "recognition", title: "Shout-out in the spring all-hands", reviewState: "hidden", confidence: "confirmed", importance: 0.86 }),
  event({ id: "e-bad-user-rejected", date: "2026-02-11T10:00:00Z", type: "training", title: "Completed a leadership course", reviewState: "rejected", confidence: "confirmed", importance: 0.8 }),
  event({ id: "e-bad-hidden-project", date: "2026-06-05T10:00:00Z", type: "completion", title: "Vendor shortlist completed", projectId: "p-vendor", confidence: "confirmed", importance: 0.87 }),
  event({ id: "e-bad-unverified-conf", date: "2026-09-09T10:00:00Z", type: "launch", title: "Internal app catalogue launched", confidence: "unverified", importance: 0.89 }),
  event({ id: "e-bad-proposed", date: "2026-12-10T10:00:00Z", type: "revenue", title: "Proposed upsell to Fabrikam", assertion: "proposed", confidence: "possible", importance: 0.8 }),
];

const achievements: Achievement[] = [
  { id: "a-1", eventId: "e-atlas-golive", rank: 1, category: "milestone", headline: "You took Project Atlas live", story: "In June, Atlas went live across all 14 regional offices in a single weekend cutover, with you leading the go-live.", provenance: "heuristic" },
  { id: "a-2", eventId: "e-harbour-deploy", rank: 2, category: "milestone", headline: "Harbour's pipeline reached production", story: "The Harbour data pipeline was deployed to production in October.", provenance: "heuristic" },
  { id: "a-3", eventId: "e-impact-close", rank: 3, category: "impact", headline: "Month-end close: 8 days down to 5", story: "Finance confirmed the close now finishes in 5 working days instead of 8.", provenance: "heuristic" },
  { id: "a-4", eventId: "e-issue-recon", rank: 4, category: "problem-solved", headline: "Reconciliation failures, resolved", story: "You led the fix for the month-end reconciliation failures in July.", provenance: "heuristic" },
  { id: "a-5", eventId: "e-recog-cio", rank: 5, category: "recognition", headline: "A thank-you from the CIO", story: "The CIO thanked you for the Atlas cutover.", provenance: "heuristic" },
  { id: "a-6", eventId: "e-hackday", rank: 6, category: "unexpected", headline: "The office's first accessibility hack day", story: "You ran the office's first accessibility hack day in August.", provenance: "heuristic" },
  { id: "a-7", eventId: "e-growth-cert", rank: 7, category: "growth", headline: "Certified in cloud architecture", story: "You earned a cloud architecture certification in March.", provenance: "heuristic" },
];

const timeline: TimelineEntry[] = [
  { id: "tl-1", date: "2026-01-28T11:00:00Z", label: "Chose event-driven integration for Harbour", kind: "milestone", refId: "e-decision-events" },
  { id: "tl-2", date: "2026-02-20T12:00:00Z", label: "Atlas pilot launched in Cork", kind: "milestone", refId: "e-atlas-pilot" },
  { id: "tl-3", date: "2026-03-04T10:00:00Z", label: "Started working with Diego Alvarez", kind: "new-collaborator", refId: "c-diego" },
  { id: "tl-4", date: "2026-03-12T15:00:00Z", label: "Atlas architecture signed off", kind: "milestone", refId: "e-arch-signoff" },
  { id: "tl-5", date: "2026-03-27T16:00:00Z", label: "Cloud architecture certification", kind: "growth", refId: "e-growth-cert" },
  { id: "tl-6", date: "2026-04-14T09:00:00Z", label: "Vendor Review kicked off", kind: "project-start", refId: "p-vendor" },
  { id: "tl-7", date: "2026-06-14T18:30:00Z", label: "Project Atlas went live", kind: "achievement", refId: "e-atlas-golive" },
  { id: "tl-8", date: "2026-06-20T09:00:00Z", label: "Thanked by the CIO", kind: "recognition", refId: "e-recog-cio" },
  { id: "tl-9", date: "2026-09-15T09:00:00Z", label: "Became technical lead for Harbour", kind: "growth", refId: "e-growth-lead" },
  { id: "tl-10", date: "2026-10-08T07:45:00Z", label: "Harbour pipeline in production", kind: "milestone", refId: "e-harbour-deploy" },
  { id: "tl-11", date: "2026-11-28T10:00:00Z", label: "Harbour go-live planned for February", kind: "milestone", refId: "e-bad-planned" },
  { id: "tl-12", date: "2026-12-03T14:00:00Z", label: "Harbour phase two contract awarded", kind: "milestone", refId: "e-harbour-contract" },
];

const activityByMonth = [1020, 1180, 1650, 1210, 1340, 1190, 820, 610, 1290, 1480, 1420, 760];

const raw: StoryReport = {
  schemaVersion: "1.0.0",
  reportId: "rpt-niamh-2026",
  runId: "run-niamh-2026-a",
  version: 3,
  user: {
    id: "u-niamh",
    displayName: "Niamh Byrne",
    firstName: "Niamh",
    mail: "niamh.byrne@contoso.com",
    timeZone: "Europe/Dublin",
    locale: "en-IE",
    homeDomains: ["contoso.com"],
  },
  period: { kind: "calendar-year", start: "2026-01-01", end: "2026-12-31", timeZone: "Europe/Dublin", label: "2026" },
  mode: "analytics",
  providersApplied: ["analytics"],
  generatedAt: "2026-12-05T09:00:00Z",
  updatedAt: "2026-12-05T09:30:00Z",
  coverage: [
    coverage("mail-sent", "complete", 3412),
    coverage("mail-received", "complete", 14980),
    coverage("calendar", "complete", 1120),
    coverage("teams-chat", "complete", 9870),
    coverage("teams-channel", "partial", 214, { notes: ["Only channels in teams you belong to are included."] }),
    coverage("files", "partial", 386, { exhaustive: false, notes: ["Files found via search; older files may be missing."] }),
    coverage("planner", "complete", 180),
    coverage("todo", "complete", 61),
    coverage("transcript", "not-requested", 0),
  ],
  metrics: [
    metric("mail.sent", "Emails sent", 3412, "count", "Emails you sent, excluding drafts and automated messages.", ["mail-sent"], { breakdown: byMonth([260, 280, 350, 300, 320, 290, 230, 170, 310, 340, 330, 232]) }),
    metric("mail.received", "Emails received", 14980, "count", "Emails delivered to your mailbox, excluding automated notifications.", ["mail-received"]),
    metric("chat.sent", "Chat messages sent", 9870, "count", "Teams messages you sent in one-to-one and group chats.", ["teams-chat"]),
    metric("channel.posts", "Channel posts", 214, "count", "Posts and replies you made in Teams channels.", ["teams-channel"], { completeness: "lower-bound" }),
    metric("meetings.count", "Meetings", 742, "count", "Meetings on your calendar that weren't cancelled or declined, excluding all-day events.", ["calendar"]),
    metric("meetings.hours", "Scheduled meeting hours", 618.5, "hours", "Total scheduled duration of those meetings: time on the calendar, not attendance.", ["calendar"]),
    metric("meetings.recurringSeries", "Recurring series", 31, "count", "Distinct recurring meeting series with at least one occurrence this year.", ["calendar"]),
    metric("meetings.organised", "Meetings organised", 168, "count", "Meetings where you were the organiser.", ["calendar"]),
    metric("files.touched", "Files created or edited", 386, "count", "Files you created or last edited in OneDrive, SharePoint and Teams.", ["files"], { completeness: "lower-bound", breakdown: byMonth([20, 25, 41, 30, 28, 33, 18, 12, 44, 52, 48, 35]) }),
    metric("files.created", "Files created", 121, "count", "Files you created in OneDrive, SharePoint and Teams.", ["files"], { completeness: "lower-bound" }),
    metric("files.byType", "Files by type", 386, "count", "The files you created or worked on, grouped by file extension.", ["files"], { completeness: "lower-bound", breakdown: { word: 160, excel: 92, powerpoint: 58, pdf: 31, onenote: 12, loop: 9, visio: 4, image: 14, video: 2, other: 4 } }),
    metric("files.byLocation", "Where your files lived", 386, "count", "The files you created or worked on, by where they live.", ["files"], { completeness: "lower-bound", breakdown: { onedrive: 142, sharepoint: 171, teams: 68, unknown: 5 } }),
    metric("files.topSites", "SharePoint and Teams sites", 14, "count", "SharePoint and Teams sites holding files you created or worked on; the top three by file count.", ["files"], { completeness: "lower-bound", valueLabel: "Project Atlas", breakdown: { "Project Atlas": 64, "Harbour Data Platform": 38, "Vendor Review": 21 } }),
    metric("tasks.completed", "Tasks completed", 241, "count", "Planner and To Do tasks you marked complete.", ["planner", "todo"]),
    metric("collaborators.total", "Collaborators", 112, "people", "People you interacted with directly: one-to-one mail and chat, small meetings and replies. Large invites don't count.", ["mail-sent", "mail-received", "teams-chat", "calendar"], { provenance: "heuristic" }),
    metric("collaborators.new", "New collaborators", 27, "people", "People whose first direct interaction with you happened this year.", ["mail-sent", "mail-received", "teams-chat", "calendar"], { provenance: "heuristic" }),
    metric("activity.byMonth", "Activity by month", 1650, "count", "Emails and chat messages you sent, meetings on your calendar and files you edited, per month.", ["mail-sent", "teams-chat", "calendar", "files"], { breakdown: byMonth(activityByMonth), valueLabel: "March" }),
    metric("activity.byWeekday", "Activity by weekday", 3240, "count", "The same activity, grouped by day of the week in your time zone.", ["mail-sent", "teams-chat", "calendar", "files"], { breakdown: { "0": 120, "1": 2890, "2": 3240, "3": 3110, "4": 2860, "5": 1610, "6": 140 }, valueLabel: "Tuesday" }),
  ],
  collaborators,
  collaborationGraph,
  projects,
  themes,
  events,
  achievements,
  timeline,
  narrative: { projectStories: {}, lookingAhead: [] },
  evidence: evidenceFor(events, projects, {
    "ev-e-recog-cio-1": "Huge thanks to Niamh and the whole team for a calm, well-run cutover weekend.",
  }),
  appliedPatchIds: [],
  costs: [],
  funnel: { rawRecords: 30123, candidateEvents: 412, significantCandidates: 64, highlights: 19, researchCandidates: 5 },
};

/** Validated rich fixture. Parsing proves the fixture honours the shared contract. */
export const richReport: StoryReport = StoryReportSchema.parse(raw);

/** A deep, independent copy for tests that mutate the fixture. */
export function cloneRich(): StoryReport {
  return structuredClone(richReport);
}

/**
 * The rich report as if only mail had been requested and both mail sources read completely: every
 * other source is "not-requested" and every mail metric is complete.
 */
export function mailOnlyCompleteReport() {
  const r = cloneRich();
  const mailSources = new Set(["mail-sent", "mail-received"]);
  r.coverage = r.coverage.map((c) =>
    mailSources.has(c.source)
      ? { ...c, status: "complete" as const, exhaustive: true, retentionGapDetected: false, notes: [] }
      : { ...c, status: "not-requested" as const, recordsRetrieved: 0, notes: [] },
  );
  r.metrics = r.metrics.map((m) => (m.sources.length > 0 && m.sources.every((s) => mailSources.has(s)) ? { ...m, completeness: "complete" as const } : m));
  return r;
}

