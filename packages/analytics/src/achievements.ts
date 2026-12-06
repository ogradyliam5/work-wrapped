import { MONTH_NAMES, stableId, type Achievement, type AchievementCategory, type EventCandidate, type EventType, type Project } from "@workwrapped/schema";
import { SOURCE_LABEL } from "./events/extract";
import { truncate } from "./text";

const CATEGORY: Record<EventType, AchievementCategory> = {
  "go-live": "milestone",
  deployment: "milestone",
  launch: "milestone",
  completion: "milestone",
  approval: "milestone",
  "sign-off": "milestone",
  "contract-award": "milestone",
  "delivery-milestone": "milestone",
  decision: "milestone",
  "issue-resolution": "problem-solved",
  "business-outcome": "impact",
  "quantified-improvement": "impact",
  savings: "impact",
  revenue: "impact",
  recognition: "recognition",
  "customer-feedback": "recognition",
  promotion: "growth",
  certification: "growth",
  training: "growth",
  "new-responsibility": "growth",
  other: "milestone",
};

export const HEADLINE_MAX = 60;

const money = (e: EventCandidate) => e.quantities.find((q) => /^(?:EUR|USD|GBP)/.test(q.unit));
const percent = (e: EventCandidate) => e.quantities.find((q) => q.unit === "percent");

/** Deterministic, evidence-grounded headline. Never claims more than the evidence type supports. */
export function headlineFor(e: EventCandidate, projectName?: string): string {
  const subj = projectName ?? e.title;
  const t = e.title;
  let h: string;
  switch (e.type) {
    case "go-live":
      h = `${subj} went live`;
      break;
    case "launch":
      h = `${subj} launched`;
      break;
    case "deployment":
      h = `${subj} deployed`;
      break;
    case "completion":
      h = `${subj} completed`;
      break;
    case "delivery-milestone":
      h = `Milestone delivered: ${subj}`;
      break;
    case "decision":
      h = projectName ? `Key decision for ${projectName}` : `Key decision: ${t}`;
      break;
    case "approval":
      h = `Approved: ${subj}`;
      break;
    case "sign-off":
      h = `Signed off: ${subj}`;
      break;
    case "contract-award":
      h = projectName ? `Contract awarded: ${projectName}` : "Contract awarded";
      break;
    case "issue-resolution":
      h = /\bsev(?:erity)?\s?1\b|\bp1\b|\bcritical\b|\bmajor incident\b/i.test(t) ? `Resolved a critical incident${projectName ? ` in ${projectName}` : ""}` : `Issue resolved${projectName ? ` in ${projectName}` : ""}`;
      break;
    case "quantified-improvement": {
      const q = percent(e) ?? e.quantities[0];
      h = q ? `Measured improvement: ${q.text}${projectName ? ` (${projectName})` : ""}` : `Measured improvement${projectName ? `: ${projectName}` : ""}`;
      break;
    }
    case "savings": {
      const q = money(e);
      h = q ? `${q.text} in documented savings` : `Documented savings${projectName ? `: ${projectName}` : ""}`;
      break;
    }
    case "revenue":
      h = `Revenue outcome: ${subj}`;
      break;
    case "business-outcome":
      h = `Business outcome: ${subj}`;
      break;
    case "customer-feedback":
      h = `Customer feedback${projectName ? ` on ${projectName}` : ""}`;
      break;
    case "recognition":
      h = projectName ? `Recognised for ${projectName}` : `Recognised: ${t}`;
      break;
    case "certification": {
      const m = /passed (?:the |your |an? )?(.+?) exam/i.exec(t) ?? /certified:?\s*(.+)$/i.exec(t);
      h = m ? `Certified: ${m[1]!.trim()}` : "New certification earned";
      break;
    }
    case "training": {
      const m = /(?:course|training|module) completed:\s*(.+)$/i.exec(t) ?? /completed (?:the )?(?:course|training|module)\s+(.+)$/i.exec(t);
      h = m ? `Completed: ${m[1]!.trim()}` : `Training completed: ${t}`;
      break;
    }
    case "new-responsibility":
      h = `New responsibility: ${subj}`;
      break;
    case "promotion":
      h = "Promoted";
      break;
    default:
      h = t;
  }
  return truncate(h, HEADLINE_MAX);
}

const PERSONAL = new Set<EventType>(["certification", "training", "promotion"]);
const CREDITED = new Set<EventType>(["recognition", "customer-feedback", "new-responsibility"]);

function contributionSentence(e: EventCandidate): string {
  if (PERSONAL.has(e.type) && e.contribution === "led") return " A personal milestone.";
  if (CREDITED.has(e.type) && e.contribution === "led") return " You were credited with leading this.";
  if (CREDITED.has(e.type) && e.contribution === "contributed") return " You were credited directly.";
  switch (e.contribution) {
    case "led":
      return " The evidence shows you leading this.";
    case "contributed":
      return " You contributed directly.";
    case "participated":
      return " You were part of it.";
    default:
      return "";
  }
}

/** Deterministic story paragraph (no excerpts, so it is safe to share). */
export function storyFor(e: EventCandidate, timeZoneParts: { day: number; month: number }): string {
  const date = `${timeZoneParts.day} ${MONTH_NAMES[timeZoneParts.month - 1]}`;
  const outcome = e.quantities.length ? ` Documented outcome: ${e.quantities.map((q) => q.text).join(", ")}.` : "";
  const sources = e.sourceTypes.map((s) => SOURCE_LABEL[s]).join(", ");
  const n = e.evidenceIds.length;
  return truncate(`${date}: ${e.title.replace(/[.!?]+$/, "")}.${contributionSentence(e)}${outcome} Backed by ${n} ${n === 1 ? "item" : "items"} (${sources}).`, 600);
}

export interface SelectAchievementsInput {
  highlightIds: readonly string[];
  projects?: readonly Project[];
  /** Local day/month of an ISO date in the user's zone. */
  localDate: (iso: string) => { day: number; month: number };
}

/**
 * Turn selected highlights into ranked achievements with categories and template headlines/stories.
 * At most one highlight outside the main projects is promoted to "unexpected".
 */
export function selectAchievements(events: readonly EventCandidate[], input: SelectAchievementsInput): Achievement[] {
  const byId = new Map(events.map((e) => [e.id, e] as const));
  const projects = new Map((input.projects ?? []).map((p) => [p.id, p] as const));
  const highlights = input.highlightIds.map((id) => byId.get(id)).filter((e): e is EventCandidate => !!e);
  let unexpectedId: string | undefined;
  if (highlights.length >= 6) {
    const pick = highlights
      .filter((e) => !e.projectId && ["recognition", "other", "business-outcome", "customer-feedback"].includes(e.type))
      .sort((a, b) => b.scores.uniqueness - a.scores.uniqueness || b.importance - a.importance || a.id.localeCompare(b.id))[0];
    unexpectedId = pick?.id;
  }
  return highlights.map((e, i) => {
    const p = e.projectId ? projects.get(e.projectId) : undefined;
    const projectName = p && p.status !== "hidden" ? p.name : undefined;
    return {
      id: stableId("ach", e.id),
      eventId: e.id,
      rank: i + 1,
      category: e.id === unexpectedId ? "unexpected" : CATEGORY[e.type],
      headline: headlineFor(e, projectName),
      story: storyFor(e, input.localDate(e.date)),
      provenance: "heuristic",
    };
  });
}
