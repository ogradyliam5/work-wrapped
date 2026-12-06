import type { z } from "zod";
import { WrappedReport, WrappedSlide } from "@workwrapped/schema";

/**
 * A small, coherent, fully synthetic WrappedReport. Last-resort fallback for the dev demo
 * loader and the deterministic fixture used by tests (independent of sibling packages).
 */
type ReportInput = z.input<typeof WrappedReport>;
type SlideInput = z.input<typeof WrappedSlide>;

export interface MinimalReportOptions {
  reportId?: string;
  userId?: string;
  displayName?: string;
  firstName?: string;
  year?: number;
  /** Replace the built-in slides (e.g. with wrapped-ui's sampleSlides). */
  slides?: readonly unknown[];
  now?: Date;
}

export function buildMinimalReport(options: MinimalReportOptions = {}): WrappedReport {
  const year = options.year ?? 2026;
  const firstName = options.firstName ?? "Alex";
  const displayName = options.displayName ?? `${firstName} Demo`;
  const reportId = options.reportId ?? `rep_demo_${year}`;
  const now = (options.now ?? new Date(`${year}-12-05T09:00:00Z`)).toISOString();
  const d = (md: string, t = "10:00:00") => `${year}-${md}T${t}Z`;
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const series = (values: number[]) => Object.fromEntries(months.map((m, i) => [m, values[i] ?? 0]));
  const period = { start: `${year}-01-01`, end: `${year}-12-31` };
  const scores = (total: number) => ({
    milestone: total,
    contribution: total,
    corroboration: total,
    projectRelevance: total,
    quantitative: total / 2,
    uniqueness: total / 2,
    total,
  });

  const evidence: ReportInput["evidence"] = [
    { id: "ev_launch_mail", sourceType: "mail-sent", sourceId: "msg-001", title: "Atlas is live", authorRelationship: "authored", occurredAt: d("03-14"), link: "https://outlook.office.com/mail/id/msg-001", excerpt: "Atlas went live for all EMEA customers this morning.", lastVerifiedAt: now },
    { id: "ev_launch_meet", sourceType: "calendar", sourceId: "evt-002", title: "Atlas go-live review", authorRelationship: "organiser", occurredAt: d("03-14", "15:00:00"), lastVerifiedAt: now },
    { id: "ev_fix_chat", sourceType: "teams-chat", sourceId: "chat-003", title: "Billing incident", authorRelationship: "authored", occurredAt: d("06-02"), excerpt: "Root cause found and patched; invoices are flowing again.", lastVerifiedAt: now },
    { id: "ev_kudos_mail", sourceType: "mail-received", sourceId: "msg-004", title: "Thank you!", authorRelationship: "recipient", occurredAt: d("06-05"), excerpt: "Huge thanks for turning the billing incident around so fast.", lastVerifiedAt: now },
    { id: "ev_cert_file", sourceType: "files", sourceId: "file-005", title: "Azure certification.pdf", authorRelationship: "created", occurredAt: d("09-20"), lastVerifiedAt: now },
    { id: "ev_savings_file", sourceType: "files", sourceId: "file-006", title: "Q4 savings review.xlsx", authorRelationship: "modified", occurredAt: d("11-10"), excerpt: "Cloud spend down 18% year on year.", lastVerifiedAt: now },
  ];

  const events: ReportInput["events"] = [
    { id: "evt_atlas_live", date: d("03-14"), month: `${year}-03`, projectId: "prj_atlas", type: "go-live", title: "Launched Atlas to all EMEA customers", description: "Led the Atlas rollout to general availability.", assertion: "completed", contribution: "led", evidenceIds: ["ev_launch_mail", "ev_launch_meet"], sourceTypes: ["mail-sent", "calendar"], scores: scores(0.9), importance: 0.92, confidence: "confirmed", verification: "corroborated", provider: "analytics", provenance: "heuristic", clusterKey: "atlas-go-live" },
    { id: "evt_billing_fix", date: d("06-02"), month: `${year}-06`, projectId: "prj_billing", type: "issue-resolution", title: "Resolved the June billing incident", description: "Found and patched the root cause of failed invoices.", assertion: "completed", contribution: "led", evidenceIds: ["ev_fix_chat"], sourceTypes: ["teams-chat"], scores: scores(0.8), importance: 0.81, confidence: "likely", verification: "unverified", provider: "analytics", provenance: "heuristic", clusterKey: "billing-incident" },
    { id: "evt_kudos", date: d("06-05"), month: `${year}-06`, projectId: "prj_billing", type: "recognition", title: "Thanked by the finance director", description: "Recognised for the fast incident turnaround.", assertion: "completed", contribution: "mentioned", evidenceIds: ["ev_kudos_mail"], sourceTypes: ["mail-received"], scores: scores(0.6), importance: 0.64, confidence: "likely", verification: "unverified", provider: "analytics", provenance: "heuristic", clusterKey: "billing-kudos" },
    { id: "evt_cert", date: d("09-20"), month: `${year}-09`, type: "certification", title: "Earned an Azure certification", description: "Passed the Azure Solutions Architect exam.", assertion: "completed", contribution: "led", evidenceIds: ["ev_cert_file"], sourceTypes: ["files"], scores: scores(0.5), importance: 0.55, confidence: "possible", verification: "unverified", provider: "analytics", provenance: "heuristic", clusterKey: "azure-cert" },
    { id: "evt_savings", date: d("11-10"), month: `${year}-11`, projectId: "prj_cloud", type: "savings", title: "Cut cloud spend by 18%", description: "Right-sized the platform and retired idle resources.", assertion: "completed", contribution: "contributed", quantities: [{ value: 18, unit: "percent", text: "18%" }], evidenceIds: ["ev_savings_file"], sourceTypes: ["files"], scores: scores(0.7), importance: 0.72, confidence: "likely", verification: "unverified", provider: "analytics", provenance: "heuristic", clusterKey: "cloud-savings" },
  ];

  const achievements: ReportInput["achievements"] = [
    { id: "ach_atlas", eventId: "evt_atlas_live", rank: 1, category: "milestone", headline: "You took Atlas live", story: "From pilot to every EMEA customer in one quarter.", provenance: "heuristic" },
    { id: "ach_billing", eventId: "evt_billing_fix", rank: 2, category: "problem-solved", headline: "You fixed billing when it mattered", story: "Invoices flowing again within a day.", provenance: "heuristic" },
    { id: "ach_savings", eventId: "evt_savings", rank: 3, category: "impact", headline: "You cut cloud spend 18%", story: "A leaner platform for next year.", provenance: "heuristic" },
  ];

  const projects: ReportInput["projects"] = [
    { id: "prj_atlas", name: "Atlas", status: "inferred", provenance: "heuristic", keywords: ["atlas", "rollout"], firstActivity: d("01-08"), lastActivity: d("12-01"), activityByMonth: series([40, 55, 80, 30, 20, 15, 10, 10, 12, 15, 10, 5]), totalActivity: 302, share: 0.46, collaboratorIds: ["col_sam", "col_priya"], evidenceIds: ["ev_launch_mail", "ev_launch_meet"], signals: { subjects: 40, meetingSeries: 3, files: 12 }, score: 0.9, summary: "Customer platform launch." },
    { id: "prj_billing", name: "Billing Modernisation", status: "inferred", provenance: "heuristic", keywords: ["billing", "invoices"], firstActivity: d("04-01"), lastActivity: d("10-30"), activityByMonth: series([0, 0, 0, 20, 30, 60, 25, 10, 8, 5, 0, 0]), totalActivity: 158, share: 0.24, collaboratorIds: ["col_jo"], evidenceIds: ["ev_fix_chat", "ev_kudos_mail"], signals: { chats: 30 }, score: 0.7 },
    { id: "prj_cloud", name: "Cloud Cost Review", status: "inferred", provenance: "heuristic", keywords: ["finops"], firstActivity: d("08-15"), lastActivity: d("11-28"), activityByMonth: series([0, 0, 0, 0, 0, 0, 0, 10, 20, 30, 35, 5]), totalActivity: 100, share: 0.15, collaboratorIds: ["col_priya"], evidenceIds: ["ev_savings_file"], signals: { files: 8 }, score: 0.6 },
  ];

  const collaborators: ReportInput["collaborators"] = [
    { id: "col_sam", displayName: "Sam Rivera", email: "sam.rivera@contoso.example", firstInteraction: d("01-08"), lastInteraction: d("12-01"), directInteractions: 210, channels: { mail: 80, chat: 90, meetings: 40 }, activeMonths: 12, spanDays: 327, strength: 0.9, isNew: false, projectIds: ["prj_atlas"] },
    { id: "col_priya", displayName: "Priya Shah", email: "priya.shah@contoso.example", firstInteraction: d("02-02"), lastInteraction: d("11-28"), directInteractions: 150, channels: { mail: 50, chat: 70, meetings: 30 }, activeMonths: 10, spanDays: 300, strength: 0.75, isNew: false, projectIds: ["prj_atlas", "prj_cloud"] },
    { id: "col_jo", displayName: "Jo Okafor", email: "jo.okafor@fabrikam.example", isExternal: true, firstInteraction: d("04-01"), lastInteraction: d("10-30"), directInteractions: 60, channels: { mail: 30, chat: 20, meetings: 10 }, activeMonths: 7, spanDays: 212, strength: 0.4, isNew: true, projectIds: ["prj_billing"] },
  ];

  const builtInSlides: SlideInput[] = [
    { id: "s_intro", order: 0, palette: "ember", scene: "intro", headline: `${firstName}, this was your ${year}`, data: { firstName, periodLabel: String(year), tagline: "Your work, your impact, your year." } },
    { id: "s_motion", order: 1, palette: "voltage", scene: "year-in-motion", kicker: "Your year in motion", headline: "4,812 moments of work", footnote: "Sent mail, meetings attended, chat messages and files you edited.", data: { total: 4812, unitLabel: "moments", breakdown: [{ label: "Emails sent", value: 1630, source: "mail-sent" }, { label: "Meetings", value: 642, source: "calendar" }, { label: "Chat messages", value: 2210, source: "teams-chat" }, { label: "Files edited", value: 330, source: "files" }] } },
    { id: "s_meetings", order: 2, palette: "coral", scene: "meeting-marathon", headline: "412 hours in meetings", data: { hours: 412, meetings: 642, recurringSeries: 18, comparison: { label: "London to Sydney flights", value: 18, unit: "flights" } } },
    { id: "s_projects", order: 3, palette: "lime", scene: "top-projects", headline: "Atlas led your year", evidenceIds: ["ev_launch_mail"], data: { projects: [{ id: "prj_atlas", name: "Atlas", share: 0.46, activity: 302, inferred: true, months: 12 }, { id: "prj_billing", name: "Billing Modernisation", share: 0.24, activity: 158, inferred: true, months: 7 }, { id: "prj_cloud", name: "Cloud Cost Review", share: 0.15, activity: 100, inferred: true, months: 5 }] } },
    { id: "s_moments", order: 4, palette: "aurora", scene: "standout-moments", headline: "Moments that stood out", evidenceIds: ["ev_launch_mail", "ev_fix_chat", "ev_savings_file"], provenance: ["heuristic"], data: { moments: [{ eventId: "evt_atlas_live", date: d("03-14"), title: "Launched Atlas to all EMEA customers", type: "go-live", confidence: "confirmed", projectName: "Atlas" }, { eventId: "evt_billing_fix", date: d("06-02"), title: "Resolved the June billing incident", type: "issue-resolution", confidence: "likely", projectName: "Billing Modernisation" }, { eventId: "evt_savings", date: d("11-10"), title: "Cut cloud spend by 18%", type: "savings", confidence: "likely", projectName: "Cloud Cost Review" }] } },
    { id: "s_recognition", order: 5, palette: "sunrise", scene: "recognition", headline: "People noticed", shareable: false, evidenceIds: ["ev_kudos_mail"], data: { items: [{ eventId: "evt_kudos", date: d("06-05"), title: "Thanked by the finance director", type: "recognition", confidence: "likely", quote: "Huge thanks for turning the billing incident around so fast.", from: "Finance director" }] } },
    { id: "s_style", order: 6, palette: "midnight", scene: "work-style", headline: "You are a Builder", data: { archetypeId: "builder", label: "The Builder", description: "You ship things.", basis: ["3 launches", "High file activity"] } },
    { id: "s_defining", order: 7, palette: "ember", scene: "defining-achievement", headline: "Your defining moment", evidenceIds: ["ev_launch_mail", "ev_launch_meet"], data: { moment: { eventId: "evt_atlas_live", date: d("03-14"), title: "Launched Atlas to all EMEA customers", type: "go-live", confidence: "confirmed", projectName: "Atlas" }, headline: "You took Atlas live", story: "From pilot to every EMEA customer in one quarter.", alternatives: [{ eventId: "evt_billing_fix", title: "Resolved the June billing incident" }, { eventId: "evt_savings", title: "Cut cloud spend by 18%" }] } },
    { id: "s_ahead", order: 8, palette: "aurora", scene: "looking-ahead", headline: "Looking ahead", data: { suggestions: ["Share the Atlas playbook", "Mentor someone through certification"] } },
    { id: "s_summary", order: 9, palette: "mono", scene: "summary", headline: `${firstName}'s ${year}, wrapped`, data: { firstName, periodLabel: String(year), stats: [{ label: "Moments", value: "4,812" }, { label: "Meeting hours", value: "412" }, { label: "Collaborators", value: "38" }], topProjects: ["Atlas", "Billing Modernisation", "Cloud Cost Review"], topThemes: ["Launches", "Reliability"], topCollaborators: ["Sam Rivera", "Priya Shah"], archetype: "The Builder", definingAchievement: "You took Atlas live" } },
    { id: "s_share", order: 10, palette: "mono", scene: "share", headline: "Share your Wrapped", data: { options: [{ slideId: "s_intro", label: "Intro", defaultSelected: true }, { slideId: "s_motion", label: "Year in motion", defaultSelected: true }, { slideId: "s_summary", label: "Summary", defaultSelected: true }] } },
  ];

  const raw: ReportInput = {
    schemaVersion: "1.0.0",
    reportId,
    runId: `run_${reportId}`,
    version: 1,
    user: { id: options.userId ?? "demo-user", displayName, firstName, timeZone: "Europe/Dublin", homeDomains: ["contoso.example"] },
    period: { kind: "calendar-year", ...period, timeZone: "Europe/Dublin", label: String(year) },
    mode: "analytics",
    providersApplied: ["analytics"],
    generatedAt: now,
    updatedAt: now,
    coverage: [
      { source: "mail-sent", status: "complete", recordsRetrieved: 1630, earliestRecord: d("01-02"), latestRecord: d("12-04"), permissions: ["Mail.Read"] },
      { source: "mail-received", status: "complete", recordsRetrieved: 5400, permissions: ["Mail.Read"] },
      { source: "calendar", status: "complete", recordsRetrieved: 642, permissions: ["Calendars.Read"] },
      { source: "teams-chat", status: "partial", recordsRetrieved: 2210, retentionGapDetected: true, earliestRecord: d("03-01"), permissions: ["Chat.Read"], notes: ["Chat retention policy removed messages older than 9 months."] },
      { source: "files", status: "partial", recordsRetrieved: 330, exhaustive: false, permissions: ["Files.Read.All"], notes: ["Files found via search; counts are a lower bound."] },
      { source: "teams-channel", status: "not-requested", recordsRetrieved: 0 },
      { source: "transcript", status: "denied", recordsRetrieved: 0, permissions: ["OnlineMeetingTranscript.Read.All"] },
    ],
    metrics: [
      { id: "m_moments", label: "Moments of work", value: 4812, unit: "count", definition: "Sent mail + meetings attended + chat messages + files edited.", period, sources: ["mail-sent", "calendar", "teams-chat", "files"], calculation: "sum", completeness: "lower-bound" },
      { id: "m_meeting_hours", label: "Meeting hours", value: 412, unit: "hours", definition: "Accepted or organised meetings, excluding all-day and cancelled.", period, sources: ["calendar"], calculation: "sum(duration)", completeness: "complete" },
      { id: "m_collaborators", label: "Collaborators", value: 38, unit: "people", definition: "People with at least 3 direct interactions.", period, sources: ["mail-sent", "teams-chat", "calendar"], calculation: "count(distinct)", completeness: "complete" },
      { id: "m_peak_month", label: "Busiest month", value: 3, unit: "month", valueLabel: "March", definition: "Month with the most moments of work.", period, sources: ["mail-sent", "calendar", "teams-chat"], calculation: "argmax", completeness: "complete" },
    ],
    collaborators,
    collaborationGraph: { edges: [{ source: "col_sam", target: "col_priya", weight: 0.6 }], communities: [{ id: "c1", label: "Atlas crew", memberIds: ["col_sam", "col_priya"] }] },
    projects,
    themes: [
      { id: "th_launch", label: "Launches", keywords: ["launch", "go-live"], weight: 0.6, trend: "rising", byMonth: series([1, 2, 5, 2, 1, 1, 1, 1, 1, 1, 1, 1]) },
      { id: "th_reliability", label: "Reliability", keywords: ["incident", "fix"], weight: 0.4, trend: "seasonal", byMonth: series([0, 0, 0, 1, 2, 5, 2, 1, 0, 0, 0, 0]) },
    ],
    events,
    achievements,
    timeline: [
      { id: "tl_1", date: d("03-14"), label: "Atlas live", kind: "milestone", refId: "evt_atlas_live" },
      { id: "tl_2", date: d("06-02"), label: "Billing incident resolved", kind: "achievement", refId: "evt_billing_fix" },
      { id: "tl_3", date: d("09-20"), label: "Azure certification", kind: "growth", refId: "evt_cert" },
    ],
    narrative: {
      yearSummary: { text: `${firstName} launched Atlas, steadied billing and made the platform leaner.`, provider: "analytics", provenance: "heuristic" },
      archetype: { id: "builder", label: "The Builder", description: "You ship things.", basis: ["3 launches", "High file activity"] },
    },
    evidence,
    slides: (options.slides as SlideInput[] | undefined) ?? builtInSlides,
    funnel: { rawRecords: 10212, candidateEvents: 140, significantCandidates: 22, highlights: 5, researchCandidates: 1 },
  };
  return WrappedReport.parse(raw);
}
