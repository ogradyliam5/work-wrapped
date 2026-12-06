import { NEW_COLLEAGUES, SCRIPTED } from "./scenario";

/**
 * Ground truth for evaluating the deterministic event engine on the synthetic year.
 * - `achievements`: distinct real events that SHOULD surface as completed candidates
 *   (several messages may support one event; they must be merged).
 * - `traps`: statements that must NOT become completed events.
 */
export interface GroundTruthEvent {
  eventKey: string;
  expectedType: string;
  month: string; // MM
  project?: string;
  supportingMessages: number;
  /** Planted phrases an evaluator can match against candidate titles/descriptions/signals. */
  subject: string;
}

const achievementsMap = new Map<string, GroundTruthEvent>();
for (const s of SCRIPTED) {
  if (!s.eventKey) continue;
  const existing = achievementsMap.get(s.eventKey);
  if (existing) existing.supportingMessages++;
  else if (s.truth === "achievement")
    achievementsMap.set(s.eventKey, { eventKey: s.eventKey, expectedType: s.expectedType ?? "other", month: s.date.slice(0, 2), project: s.project, supportingMessages: 1, subject: s.subject });
}
for (const s of SCRIPTED) if (s.truth === "duplicate" && s.eventKey && achievementsMap.has(s.eventKey)) {
  // counted above
}

export const DEMO_GROUND_TRUTH = {
  achievements: [...achievementsMap.values()],
  traps: SCRIPTED.filter((s) => s.truth.endsWith("-trap")).map((s) => ({ key: s.key, truth: s.truth, month: s.date.slice(0, 2), subject: s.subject, text: s.text })),
  /** The month with almost no activity (annual leave) that still holds a major event. */
  quietMonth: "08",
  quietMonthEvent: "sev1",
  /** People first contacted this year (the Copilot pilot crew; project traffic starts in July). */
  newCollaboratorKeys: [...NEW_COLLEAGUES],
  /**
   * Plausibly important but weakly evidenced statements: the deterministic engine should flag them as
   * research candidates (high importance, confidence "possible"/"unverified") and never confirm them.
   */
  researchCandidates: SCRIPTED.filter((s) => s.truth === "uncertain-achievement").map((s) => ({
    key: s.key,
    expectedType: s.expectedType ?? "other",
    month: s.date.slice(0, 2),
    project: s.project,
    subject: s.subject,
    channel: s.channel,
  })),
  bots: ["noreply@contoso.com", "azuredevops@notifications.contoso.com", "no-reply@certifications.example", "learning-noreply@contoso.com", "newsletter@contoso.com"],
  distributionLists: ["all-staff@contoso.com", "architecture-guild@contoso.com"],
  projects: ["Project Atlas", "Lakehouse Migration", "Copilot Pilot", "Observability Platform RFP"],
};
