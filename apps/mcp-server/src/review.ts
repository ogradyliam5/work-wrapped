import { planSlides as storyPlanSlides } from "@workwrapped/story";
import { stableId, UserPreferences, WrappedSlide, type EventCandidate, type WrappedReport } from "@workwrapped/schema";

/**
 * User review of highlights (accept / edit / hide / choose defining achievement) and
 * preference merging. Reviews mutate the user's own ledger copy and bump `version`.
 */
export type ReviewAction = "accept" | "edit" | "hide" | "reject" | "choose-defining";

export interface ReviewEdits {
  title?: string;
  description?: string;
  personalContribution?: string;
  documentedOutcome?: string;
  businessImpact?: string;
}

export interface ReviewInput {
  action: ReviewAction;
  eventId: string;
  edits?: ReviewEdits;
}

export type SlidePlanner = (report: WrappedReport) => Promise<WrappedSlide[] | undefined>;

export interface ReviewOutcome {
  report: WrappedReport;
  message: string;
  replanned: boolean;
}

export class ReviewError extends Error {}

/** Walk slide data and update moment titles that reference an event. */
function retitleMoments(value: unknown, eventId: string, title: string): void {
  if (Array.isArray(value)) {
    for (const v of value) retitleMoments(v, eventId, title);
    return;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (obj.eventId === eventId && typeof obj.title === "string") obj.title = title;
    for (const v of Object.values(obj)) retitleMoments(v, eventId, title);
  }
}

function momentOf(report: WrappedReport, ev: EventCandidate) {
  return {
    eventId: ev.id,
    date: ev.date,
    title: ev.title,
    detail: ev.description || undefined,
    type: ev.type,
    confidence: ev.confidence,
    projectName: ev.projectId ? report.projects.find((p) => p.id === ev.projectId)?.name : undefined,
  };
}

/** Planner from @workwrapped/story when it exports planSlides; tolerant of signature variants. */
export async function loadStoryPlanner(): Promise<SlidePlanner | undefined> {
  try {
    const planSlides = storyPlanSlides as (r: WrappedReport, o?: unknown) => unknown;
    if (typeof planSlides !== "function") return undefined;
    return async (report) => {
      const out = (await planSlides(report)) as unknown;
      const slides = Array.isArray(out) ? out : (out as { slides?: unknown })?.slides;
      const parsed = WrappedSlide.array().safeParse(slides);
      return parsed.success && parsed.data.length ? parsed.data : undefined;
    };
  } catch {
    return undefined;
  }
}

export async function applyReview(
  current: WrappedReport,
  input: ReviewInput,
  opts: { now: Date; planner?: SlidePlanner },
): Promise<ReviewOutcome> {
  const report = structuredClone(current);
  const ev = report.events.find((e) => e.id === input.eventId);
  if (!ev) throw new ReviewError(`No highlight with id ${input.eventId} in this report.`);
  let message = "";
  let replanned = false;

  switch (input.action) {
    case "accept":
      ev.reviewState = "accepted";
      message = `Accepted "${ev.title}".`;
      break;
    case "reject":
      ev.reviewState = "rejected";
      message = `Marked "${ev.title}" as not right. It won't appear in your story.`;
      break;
    case "hide":
      ev.reviewState = "hidden";
      message = `Hidden "${ev.title}". It will no longer appear in your story; accept it again to restore it.`;
      break;
    case "edit": {
      const e = input.edits ?? {};
      if (!Object.values(e).some((v) => typeof v === "string" && v.trim())) throw new ReviewError("Provide at least one field to edit.");
      if (e.title?.trim()) ev.title = e.title.trim();
      if (e.description !== undefined) ev.description = e.description.trim();
      if (e.personalContribution !== undefined) ev.personalContribution = e.personalContribution.trim() || undefined;
      if (e.documentedOutcome !== undefined) ev.documentedOutcome = e.documentedOutcome.trim() || undefined;
      if (e.businessImpact !== undefined) ev.businessImpact = e.businessImpact.trim() || undefined;
      ev.reviewState = "edited";
      if (e.title?.trim()) {
        retitleMoments(report.slides, ev.id, ev.title);
        for (const a of report.achievements) if (a.eventId === ev.id) a.headline = ev.title;
        for (const t of report.timeline) if (t.refId === ev.id) t.label = ev.title;
      }
      message = `Updated "${ev.title}".`;
      break;
    }
    case "choose-defining": {
      ev.reviewState = "accepted";
      let chosen = report.achievements.find((a) => a.eventId === ev.id);
      if (!chosen) {
        chosen = {
          id: stableId("ach", report.reportId, ev.id),
          eventId: ev.id,
          rank: 1,
          category: "milestone",
          headline: ev.title,
          story: ev.description,
          provenance: "user",
        };
        report.achievements.push(chosen);
      }
      const others = report.achievements.filter((a) => a !== chosen).sort((a, b) => a.rank - b.rank);
      chosen.rank = 1;
      others.forEach((a, i) => (a.rank = i + 2));

      const planned = opts.planner ? await opts.planner(report).catch(() => undefined) : undefined;
      if (planned) {
        report.slides = planned;
        replanned = true;
      } else {
        // No story planner available: update only the defining-achievement scene in place.
        for (const slide of report.slides) {
          if (slide.scene !== "defining-achievement") continue;
          const previous = slide.data.moment;
          slide.data.moment = momentOf(report, ev);
          slide.data.headline = chosen.headline;
          slide.data.story = chosen.story;
          slide.data.alternatives = [
            ...(previous.eventId !== ev.id ? [{ eventId: previous.eventId, title: previous.title }] : []),
            ...slide.data.alternatives.filter((a) => a.eventId !== ev.id && a.eventId !== previous.eventId),
          ];
          slide.evidenceIds = [...ev.evidenceIds];
        }
        for (const slide of report.slides) {
          if (slide.scene === "summary") slide.data.definingAchievement = chosen.headline;
        }
      }
      message = `"${chosen.headline}" is now your defining achievement.`;
      break;
    }
  }

  report.version += 1;
  report.updatedAt = opts.now.toISOString();
  if (!report.providersApplied.includes("user")) report.providersApplied.push("user");
  return { report, message, replanned };
}

// ------------------------------------------------------------------ preferences

export interface PreferencesPatch {
  sources?: Partial<Record<string, boolean>>;
  contentAccess?: UserPreferences["contentAccess"];
  excludePeople?: string[];
  includePeople?: string[];
  excludeKeywords?: string[];
  includeKeywords?: string[];
  projectAliases?: { alias: string; project: string }[];
  removeProjectAliases?: string[];
  afterHours?: Partial<UserPreferences["afterHours"]>;
  showArchetype?: boolean;
  showLookingAhead?: boolean;
  invitationOptOut?: boolean;
  snoozeInvitationsUntil?: string | null;
}

export function defaultPreferences(userId: string): UserPreferences {
  return UserPreferences.parse({ userId });
}

const addUnique = (list: string[], add: string[] = [], remove: string[] = []) => {
  const removeSet = new Set(remove.map((s) => s.trim().toLowerCase()));
  const out = list.filter((s) => !removeSet.has(s.toLowerCase()));
  for (const raw of add) {
    const s = raw.trim();
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
};

export function mergePreferences(current: UserPreferences, patch: PreferencesPatch): UserPreferences {
  const next: UserPreferences = structuredClone(current);
  if (patch.sources) {
    for (const [k, v] of Object.entries(patch.sources)) if (typeof v === "boolean") (next.sources as Record<string, boolean>)[k] = v;
  }
  if (patch.contentAccess) next.contentAccess = patch.contentAccess;
  next.excludedPeople = addUnique(next.excludedPeople, patch.excludePeople, patch.includePeople);
  next.excludedKeywords = addUnique(next.excludedKeywords, patch.excludeKeywords, patch.includeKeywords);
  if (patch.projectAliases || patch.removeProjectAliases) {
    const drop = new Set([...(patch.removeProjectAliases ?? []), ...(patch.projectAliases ?? []).map((a) => a.alias)].map((s) => s.toLowerCase()));
    next.projectAliases = [...next.projectAliases.filter((a) => !drop.has(a.alias.toLowerCase())), ...(patch.projectAliases ?? [])];
  }
  if (patch.afterHours) next.afterHours = { ...next.afterHours, ...Object.fromEntries(Object.entries(patch.afterHours).filter(([, v]) => v !== undefined)) };
  if (patch.showArchetype !== undefined) next.showArchetype = patch.showArchetype;
  if (patch.showLookingAhead !== undefined) next.showLookingAhead = patch.showLookingAhead;
  if (patch.invitationOptOut !== undefined) next.invitationOptOut = patch.invitationOptOut;
  if (patch.snoozeInvitationsUntil !== undefined) {
    if (patch.snoozeInvitationsUntil === null) delete next.invitationSnoozedUntil;
    else next.invitationSnoozedUntil = patch.snoozeInvitationsUntil;
  }
  return UserPreferences.parse(next);
}
