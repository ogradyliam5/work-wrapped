/**
 * The scripted storyline for the synthetic year. Background activity is generated
 * stochastically around these projects; the `SCRIPTED` messages are planted signals
 * (real achievements AND deliberate traps) with known ground truth.
 */

export interface SeriesDef {
  subject: string;
  cadence: "daily" | "weekly" | "biweekly" | "monthly";
  weekday: number; // 1=Mon..5=Fri (ignored for daily)
  hour: number;
  minute?: number;
  durationMin: number;
  from: string; // MM-DD
  to: string; // MM-DD
  attendees: string[];
  organiser: string; // cast key or "me"
  online?: boolean;
}

export interface ProjectDef {
  key: string;
  name: string;
  code: string;
  /** Relative activity weight per month, Jan..Dec. */
  months: number[];
  team: string[];
  subjects: string[];
  chatTopic: string;
  channel?: { team: string; channel: string };
  files: string[];
  tasks: string[];
  series: SeriesDef[];
}

export const PROJECTS: ProjectDef[] = [
  {
    key: "atlas",
    name: "Project Atlas",
    code: "ATLAS",
    months: [0.6, 0.8, 1.0, 1.1, 1.4, 1.6, 0.9, 0.3, 0.4, 0.2, 0.1, 0.05],
    team: ["sarah", "tomas", "priya", "ciaran", "emma", "oisin", "anna", "luis"],
    subjects: [
      "[ATLAS] Sprint {n} review",
      "Atlas portal – UAT defects triage",
      "ATL-{t} login timeout fix",
      "Atlas customer portal: API gateway design",
      "Atlas cutover plan – draft",
      "ATLAS release readiness checklist",
      "Atlas portal performance test results",
      "Atlas: Fabrikam onboarding journey",
      "[ATLAS] architecture runway for portal search",
    ],
    chatTopic: "Atlas core team",
    channel: { team: "Atlas Programme", channel: "Engineering" },
    files: [
      "Atlas - Solution Design v{n}.docx",
      "Atlas cutover runbook.docx",
      "Atlas portal API contracts.xlsx",
      "Atlas release readiness.pptx",
      "Atlas UAT defect log.xlsx",
    ],
    tasks: ["Review Atlas API gateway PR", "Update Atlas cutover runbook", "Atlas security review sign-off prep", "Atlas load test analysis"],
    series: [
      { subject: "Atlas daily stand-up", cadence: "daily", weekday: 0, hour: 9, minute: 30, durationMin: 15, from: "01-12", to: "07-10", attendees: ["sarah", "tomas", "priya", "ciaran", "emma", "oisin"], organiser: "sarah", online: true },
      { subject: "Atlas sprint review", cadence: "biweekly", weekday: 4, hour: 14, durationMin: 60, from: "01-15", to: "07-30", attendees: ["sarah", "tomas", "priya", "ciaran", "emma", "oisin", "declan"], organiser: "sarah", online: true },
      { subject: "Fabrikam x Contoso: Atlas steering", cadence: "monthly", weekday: 2, hour: 15, durationMin: 60, from: "02-03", to: "09-30", attendees: ["anna", "luis", "sarah", "declan"], organiser: "me", online: true },
    ],
  },
  {
    key: "dpm",
    name: "Lakehouse Migration",
    code: "DPM",
    months: [0.1, 0.4, 0.8, 0.9, 0.7, 0.8, 1.0, 0.4, 1.2, 1.4, 0.9, 0.3],
    team: ["aisling", "marco", "fiona", "rajesh", "lena", "kevin"],
    subjects: [
      "Lakehouse migration: pipeline wave {n}",
      "DPM – cost model for the lakehouse",
      "Lakehouse: medallion layer naming conventions",
      "DPM migration tracker update",
      "Lakehouse migration – legacy cluster decommission plan",
      "DPM data quality checks",
      "Lakehouse governance: access policies",
    ],
    chatTopic: "Lakehouse migration squad",
    channel: { team: "Data Platform", channel: "Migration" },
    files: ["DPM migration tracker.xlsx", "Lakehouse target architecture.vsdx", "DPM cost model.xlsx", "Lakehouse governance policy.docx", "DPM wave {n} runbook.docx"],
    tasks: ["Validate DPM wave pipelines", "Lakehouse access policy review", "DPM cost model refresh", "Decommission checklist for legacy cluster"],
    series: [
      { subject: "Lakehouse migration weekly", cadence: "weekly", weekday: 2, hour: 11, durationMin: 45, from: "03-02", to: "11-27", attendees: ["aisling", "marco", "fiona", "rajesh", "lena"], organiser: "aisling", online: true },
    ],
  },
  {
    key: "copilot",
    name: "Copilot Pilot",
    code: "COP",
    months: [0, 0, 0, 0, 0, 0, 0.2, 0.5, 1.0, 1.3, 1.6, 1.4],
    team: ["sinead", "jamal", "hannah", "patrick", "conor", "grace"],
    subjects: [
      "Copilot pilot – licensing and readiness",
      "COP: pilot cohort selection",
      "Copilot pilot adoption metrics (week {n})",
      "Copilot pilot – security & data governance review",
      "Copilot champions network kick-off",
      "COP prompt gallery for the pilot",
    ],
    chatTopic: "Copilot pilot crew",
    channel: { team: "Digital Workplace", channel: "Copilot Pilot" },
    files: ["Copilot pilot plan.docx", "COP readiness assessment.xlsx", "Copilot champions playbook.pptx", "Copilot pilot survey results.xlsx"],
    tasks: ["Draft Copilot pilot comms", "Copilot data governance review", "Prepare champions session", "Analyse pilot survey"],
    series: [
      { subject: "Copilot pilot working group", cadence: "weekly", weekday: 4, hour: 10, durationMin: 45, from: "08-27", to: "12-18", attendees: ["sinead", "jamal", "hannah", "patrick"], organiser: "me", online: true },
    ],
  },
  {
    key: "rfp",
    name: "Observability Platform RFP",
    code: "OBS",
    months: [0, 0, 0.2, 1.0, 0.9, 0.1, 0, 0, 0, 0, 0, 0],
    team: ["orla", "kevin", "ben", "chloe", "tom", "mei"],
    subjects: [
      "Observability RFP – vendor shortlist",
      "OBS RFP scoring matrix",
      "Observability platform – proof of concept results",
      "Observability RFP: commercial clarifications",
    ],
    chatTopic: "Observability RFP panel",
    files: ["Observability RFP scoring.xlsx", "OBS requirements catalogue.docx", "Observability PoC findings.pptx"],
    tasks: ["Score vendor responses", "Observability PoC evaluation"],
    series: [],
  },
];

/** Organisation-wide recurring meetings (not projects). */
export const ORG_SERIES: SeriesDef[] = [
  { subject: "Architecture Review Board", cadence: "weekly", weekday: 2, hour: 14, durationMin: 60, from: "01-07", to: "12-16", attendees: ["declan", "david", "maeve", "aisling", "tomas"], organiser: "declan", online: true },
  { subject: "Niamh / Declan 1:1", cadence: "biweekly", weekday: 1, hour: 10, durationMin: 30, from: "01-05", to: "12-14", attendees: ["declan"], organiser: "declan", online: true },
  { subject: "Contoso all-hands", cadence: "monthly", weekday: 4, hour: 16, durationMin: 60, from: "01-29", to: "11-26", attendees: ["allstaff"], organiser: "grace", online: true },
  { subject: "Platform Guild sync", cadence: "biweekly", weekday: 3, hour: 15, durationMin: 45, from: "07-08", to: "12-16", attendees: ["ben", "chloe", "adam", "david", "maeve"], organiser: "me", online: true },
];

export const GENERAL_SUBJECTS = [
  "Quick question",
  "Friday catch-up",
  "Lunch & learn slides",
  "Out of office cover",
  "Team offsite logistics",
  "Diagram for the wiki",
  "Coffee next week?",
  "Expense approval",
  "Notes from today",
  "Can you review this?",
];

export const BOT_SUBJECTS: Array<[string, string]> = [
  ["noreply", "Your password will expire in 7 days"],
  ["devops", "Build succeeded: atlas-portal-ci #{n}"],
  ["devops", "Pull request {n} was merged"],
  ["newsletter", "Contoso Weekly: news from around the company"],
  ["allstaff", "Reminder: submit your timesheets"],
  ["learning", "New courses available this month"],
];

/** Irish public holidays 2026 + planned leave. */
export const NON_WORKING = new Set([
  "01-01", "02-02", "03-17", "04-03", "04-06", "05-04", "06-01", "08-03", "10-26", "12-25", "12-26",
]);
export const LEAVE = { from: "08-04", to: "08-21" };
export const LEAVE_2 = { from: "04-20", to: "04-24" };

/**
 * Colleagues the persona first meets this year through the Copilot pilot (project traffic starts in July).
 * They never appear in general background traffic, so they are genuinely new collaborators.
 */
export const NEW_COLLEAGUES: readonly string[] = ["sinead", "jamal", "hannah", "patrick"];

export type Truth =
  | "achievement" // should be detected as a completed, confirmed/likely event
  | "planned-trap" // planned / future intent — must NOT become a completed event
  | "negated-trap" // negated statement — must NOT become a completed event
  | "proposed-trap" // proposal / question — must NOT become a completed event
  | "tentative-trap" // hopeful / tentative — must NOT become a completed event
  | "not-personal-trap" // organisation news from a DL — low personal contribution, not a highlight
  | "duplicate" // another message about an achievement already planted — must merge
  | "uncertain-achievement"; // plausibly important but weakly evidenced — a research candidate, never confirmed

export interface ScriptedMessage {
  key: string;
  truth: Truth;
  /** Ground-truth event this message supports (for duplicates and corroboration). */
  eventKey?: string;
  expectedType?: string;
  project?: string;
  date: string; // MM-DD
  hour: number;
  channel: "mail-sent" | "mail-received" | "chat" | "channel" | "meeting" | "file" | "task";
  from: string; // cast key
  to: string[];
  subject: string;
  text: string;
  importance?: "high";
}

export const SCRIPTED: ScriptedMessage[] = [
  // ---------- Atlas ----------
  { key: "atlas-adr", truth: "achievement", eventKey: "atlas-decision", expectedType: "decision", project: "atlas", date: "02-11", hour: 16, channel: "mail-sent", from: "me", to: ["sarah", "tomas", "declan"], subject: "Atlas: decision on API gateway", text: "Following the ARB today we have decided to adopt the managed API gateway for the Atlas portal. Decision recorded in ADR-004; I led the evaluation and the board approved the recommendation." },
  { key: "atlas-plan-golive", truth: "planned-trap", project: "atlas", date: "05-22", hour: 11, channel: "mail-sent", from: "me", to: ["sarah", "tomas", "anna"], subject: "Atlas go-live timing", text: "We plan to go live next Friday if the final UAT run is clean. Cutover rehearsal is scheduled for Wednesday." },
  { key: "atlas-not-golive", truth: "negated-trap", project: "atlas", date: "05-29", hour: 9, channel: "mail-received", from: "sarah", to: ["me", "tomas", "declan"], subject: "RE: Atlas go-live timing", text: "Update: the go-live will not happen this week. We found a blocking defect in payments, so production deployment is postponed until the fix is verified." },
  { key: "atlas-golive", truth: "achievement", eventKey: "atlas-golive", expectedType: "go-live", project: "atlas", date: "06-13", hour: 7, channel: "mail-sent", from: "me", to: ["sarah", "tomas", "priya", "ciaran", "emma", "oisin", "declan", "anna", "luis"], subject: "Atlas portal is live in production", text: "We went live this morning! The new Atlas customer portal is live in production for all Fabrikam users. Huge thanks to the team — I coordinated the overnight cutover and it completed with zero downtime." , importance: "high" },
  { key: "atlas-golive-dup1", truth: "duplicate", eventKey: "atlas-golive", project: "atlas", date: "06-13", hour: 8, channel: "chat", from: "tomas", to: ["me", "sarah", "priya", "ciaran", "emma", "oisin"], subject: "Atlas core team", text: "Atlas is live in production 🎉 cutover completed, smoke tests all green" },
  { key: "atlas-golive-dup2", truth: "duplicate", eventKey: "atlas-golive", project: "atlas", date: "06-13", hour: 10, channel: "mail-received", from: "declan", to: ["me", "sarah", "grace"], subject: "RE: Atlas portal is live in production", text: "Congratulations Niamh and team on the successful launch of the Atlas portal — great work leading the cutover." },
  { key: "atlas-feedback", truth: "achievement", eventKey: "atlas-feedback", expectedType: "quantified-improvement", project: "atlas", date: "07-16", hour: 14, channel: "mail-received", from: "anna", to: ["me", "sarah"], subject: "Atlas portal – first month results", text: "The new portal reduced our customer onboarding time by 40% in its first month, and support tickets dropped by 25%. Thank you for leading the delivery." },
  { key: "atlas-hopeful", truth: "tentative-trap", project: "atlas", date: "09-09", hour: 15, channel: "chat", from: "sarah", to: ["me", "tomas"], subject: "Atlas core team", text: "Hopefully we can launch the Atlas mobile app by Christmas, maybe, if funding lands" },
  // ---------- Observability RFP ----------
  { key: "rfp-award", truth: "achievement", eventKey: "rfp-award", expectedType: "contract-award", project: "rfp", date: "05-19", hour: 12, channel: "mail-received", from: "orla", to: ["me", "kevin", "ben", "chloe"], subject: "Observability RFP – contract awarded", text: "The contract has been awarded to Northwind Traders following the panel's recommendation. Niamh, your technical evaluation was decisive — thank you." },
  // ---------- Lakehouse migration ----------
  { key: "dpm-decision", truth: "achievement", eventKey: "dpm-decision", expectedType: "decision", project: "dpm", date: "03-04", hour: 15, channel: "mail-sent", from: "me", to: ["aisling", "marco", "declan"], subject: "Lakehouse migration: platform decision", text: "Architecture decision: we've decided to adopt the lakehouse pattern on the new data platform. I wrote ADR-007 and the ARB approved it today." },
  { key: "dpm-signoff-neg", truth: "negated-trap", project: "dpm", date: "06-24", hour: 10, channel: "mail-received", from: "kevin", to: ["me", "aisling"], subject: "DPM – cost model for the lakehouse", text: "Finance is not planning to sign off the phase 2 budget until Q3, so please don't treat this as approved." },
  { key: "dpm-k8s", truth: "proposed-trap", project: "dpm", date: "07-08", hour: 11, channel: "chat", from: "marco", to: ["me", "aisling"], subject: "Lakehouse migration squad", text: "Proposal: should we move the ingestion workers to Kubernetes? Worth discussing at ARB?" },
  { key: "dpm-complete", truth: "achievement", eventKey: "dpm-complete", expectedType: "completion", project: "dpm", date: "10-22", hour: 17, channel: "mail-sent", from: "me", to: ["aisling", "marco", "fiona", "rajesh", "lena", "declan", "kevin"], subject: "Lakehouse migration completed", text: "The lakehouse migration is complete: all 120 pipelines have been migrated and the legacy cluster was decommissioned yesterday, saving €85,000 per year in licensing and hosting." , importance: "high" },
  { key: "dpm-complete-dup", truth: "duplicate", eventKey: "dpm-complete", project: "dpm", date: "10-23", hour: 9, channel: "channel", from: "aisling", to: ["me"], subject: "Migration", text: "Legacy cluster decommissioned ✅ Migration complete — thanks Niamh for driving the final waves." },
  // ---------- Copilot pilot ----------
  { key: "cop-launch", truth: "achievement", eventKey: "cop-launch", expectedType: "launch", project: "copilot", date: "11-04", hour: 9, channel: "mail-sent", from: "me", to: ["sinead", "jamal", "hannah", "patrick", "grace"], subject: "Copilot pilot launched", text: "The Copilot pilot launched today to 200 users across four departments. I led the readiness and governance workstream." },
  { key: "cop-recognition", truth: "achievement", eventKey: "cop-recognition", expectedType: "recognition", project: "copilot", date: "12-02", hour: 16, channel: "mail-received", from: "grace", to: ["me", "declan"], subject: "Thank you – Copilot pilot", text: "Thank you Niamh for leading the Copilot pilot — fantastic work. Early results show 4 hours saved per user per week, and the board has approved the wider rollout." },
  // ---------- Quiet August: one big moment ----------
  { key: "sev1", truth: "achievement", eventKey: "sev1", expectedType: "issue-resolution", project: "atlas", date: "08-06", hour: 22, channel: "mail-sent", from: "me", to: ["tomas", "declan", "niall", "roisin"], subject: "Sev 1 resolved: payment gateway outage", text: "The Severity 1 incident is resolved. I identified the root cause (an expired certificate on the payment gateway) and restored service at 21:40; payments are flowing again.", importance: "high" },
  { key: "sev1-dup", truth: "duplicate", eventKey: "sev1", project: "atlas", date: "08-06", hour: 22, channel: "chat", from: "niall", to: ["me", "roisin"], subject: "Payments bridge", text: "Confirmed resolved — great catch on the cert Niamh, root cause found and fixed" },
  // ---------- Growth ----------
  { key: "cert", truth: "achievement", eventKey: "cert", expectedType: "certification", date: "03-20", hour: 13, channel: "mail-received", from: "certs", to: ["me"], subject: "Congratulations! You passed the Azure Solutions Architect Expert exam", text: "Congratulations, you have passed the exam and earned the Microsoft Certified: Azure Solutions Architect Expert certification." },
  { key: "training", truth: "achievement", eventKey: "training", expectedType: "training", date: "09-17", hour: 12, channel: "mail-received", from: "learning", to: ["me"], subject: "Course completed: Responsible AI fundamentals", text: "You have completed the course Responsible AI fundamentals. Your certificate of completion is attached." },
  { key: "guild-lead", truth: "achievement", eventKey: "guild-lead", expectedType: "new-responsibility", date: "06-30", hour: 11, channel: "mail-received", from: "declan", to: ["me", "david", "maeve", "ben", "chloe", "adam"], subject: "Platform Guild leadership", text: "I'm delighted to announce that Niamh will lead the Platform Guild from July, taking over responsibility for our engineering standards." },
  // ---------- Unexpected highlight ----------
  { key: "hackathon", truth: "achievement", eventKey: "hackathon", expectedType: "recognition", date: "04-16", hour: 18, channel: "mail-received", from: "eimear", to: ["me", "yuki", "adam"], subject: "Hackathon results", text: "Congratulations — your team won the 'Best use of data' award at the spring hackathon for the accessibility insights prototype!" },
  // ---------- Not personal ----------
  { key: "org-news", truth: "not-personal-trap", date: "09-24", hour: 9, channel: "mail-received", from: "allstaff", to: ["me"], subject: "Contoso launches new product line", text: "Today Contoso launched its new product line in three markets. Revenue of €2m expected in year one." },
  // ---------- Uncertain: important if true, weakly evidenced (premium research targets) ----------
  // A single external email; the persona's role is never mentioned.
  { key: "fabrikam-renewal", truth: "uncertain-achievement", eventKey: "fabrikam-renewal", expectedType: "contract-award", project: "atlas", date: "09-29", hour: 16, channel: "mail-received", from: "luis", to: ["me", "sarah", "declan", "kevin"], subject: "Fabrikam contract renewal signed", text: "Good news: Fabrikam signed the contract renewal for Atlas portal support and hosting for another three years." },
  // Subject line only, no preview: the content cannot be checked.
  { key: "dpm-phase2-board", truth: "uncertain-achievement", eventKey: "dpm-phase2-board", expectedType: "approval", project: "dpm", date: "09-15", hour: 17, channel: "mail-received", from: "kevin", to: ["me", "aisling"], subject: "Board approved €1.2m for Lakehouse phase 2", text: "" },
  // A one-line, unsourced claim in chat.
  { key: "atlas-support-costs", truth: "uncertain-achievement", eventKey: "atlas-support-costs", expectedType: "quantified-improvement", project: "atlas", date: "10-07", hour: 15, channel: "chat", from: "oisin", to: ["me", "oisin"], subject: "", text: "Atlas cut support costs by about a third this year" },
  // A nomination, not (yet) an award.
  { key: "excellence-nomination", truth: "uncertain-achievement", eventKey: "excellence-nomination", expectedType: "recognition", project: "atlas", date: "11-12", hour: 10, channel: "mail-received", from: "grace", to: ["me", "declan"], subject: "Engineering Excellence Award nomination", text: "Delighted to share that you have been nominated for the Engineering Excellence Award for leading the Atlas re-platform. Winners will be announced in January." },
];

// ---------- Files that AI tools wrote into the persona's OneDrive (fictional) ----------
// Acquisition recognises them by where the tools save files: Microsoft 365 Copilot Chat uses the
// root folder "Microsoft Copilot Chat Files"; Cowork works in "Documents/Cowork/Tasks/<task>/...".
// Names avoid event vocabulary on purpose: these are working documents, not achievements.

export interface AiFileDef {
  name: string;
  date: string; // MM-DD
  hour: number;
  /** Subfolder inside a Cowork task folder, e.g. "outputs". */
  sub?: string;
}

export const COPILOT_CHAT_FILES: AiFileDef[] = [
  { name: "Atlas API gateway options.docx", date: "02-09", hour: 11 },
  { name: "Lakehouse platform comparison.xlsx", date: "02-25", hour: 10 },
  { name: "Observability RFP vendor questions.docx", date: "04-02", hour: 14 },
  { name: "Copilot pilot readiness checklist.docx", date: "07-06", hour: 15 },
  { name: "Champions prompt guide.pptx", date: "09-15", hour: 11 },
];

/** Cowork task folders: the folder name is the persona's own label for the piece of work. */
export const COWORK_TASKS: Array<{ task: string; project: string; files: AiFileDef[] }> = [
  {
    task: "Atlas cutover runbook rehearsal",
    project: "atlas",
    files: [
      { name: "Rehearsal checklist.docx", date: "05-11", hour: 10 },
      { name: "Runbook gaps.md", date: "05-13", hour: 14 },
      { name: "Rehearsal timings.xlsx", date: "05-18", hour: 11, sub: "outputs" },
      { name: "Cutover rehearsal notes.docx", date: "05-20", hour: 16, sub: "outputs" },
      { name: "Summary.md", date: "05-26", hour: 9 },
    ],
  },
  {
    task: "Lakehouse wave 3 data quality checks",
    project: "dpm",
    files: [
      { name: "Data quality checks.md", date: "09-14", hour: 10 },
      { name: "Row counts by domain.xlsx", date: "09-16", hour: 15 },
      { name: "Wave 3 findings.docx", date: "09-22", hour: 11, sub: "outputs" },
      { name: "Open questions.md", date: "09-29", hour: 14 },
      { name: "Wave 3 quality summary.pptx", date: "10-02", hour: 10, sub: "outputs" },
    ],
  },
  {
    task: "Copilot champions onboarding pack",
    project: "copilot",
    files: [
      { name: "Champions onboarding guide.docx", date: "10-12", hour: 10 },
      { name: "Session plan.docx", date: "10-14", hour: 13 },
      { name: "FAQ.md", date: "10-20", hour: 11 },
      { name: "Onboarding deck.pptx", date: "10-27", hour: 15, sub: "outputs" },
    ],
  },
];
