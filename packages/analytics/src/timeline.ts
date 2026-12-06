import { MONTH_NAMES, stableId, zonedStartOfDay, type Achievement, type Collaborator, type EventCandidate, type Project, type TimelineEntry } from "@workwrapped/schema";
import { DAY_MS, toMs } from "./time";

export interface TimelineInput {
  events: readonly EventCandidate[];
  achievements: readonly Achievement[];
  projects: readonly Project[];
  collaborators: readonly Collaborator[];
  timeZone: string;
  periodStart: string;
  /** YYYY-MM of an ISO instant in the user's zone. */
  monthOf: (iso: string) => string;
  maxProjects?: number;
}

const KIND_ORDER: Record<TimelineEntry["kind"], number> = {
  "project-start": 0,
  "new-collaborator": 1,
  milestone: 2,
  achievement: 3,
  recognition: 4,
  growth: 5,
  "project-peak": 6,
};

/** Chronological timeline of highlights, project starts/peaks and new collaborators. */
export function buildTimeline(input: TimelineInput): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  const events = new Map(input.events.map((e) => [e.id, e] as const));
  for (const a of input.achievements) {
    const e = events.get(a.eventId);
    if (!e) continue;
    const kind: TimelineEntry["kind"] = a.category === "milestone" ? "milestone" : a.category === "recognition" ? "recognition" : a.category === "growth" ? "growth" : "achievement";
    out.push({ id: stableId("tl", a.id), date: e.date, label: a.headline, kind, refId: e.id });
  }
  const startMs = zonedStartOfDay(input.periodStart, input.timeZone).getTime();
  const visible = input.projects.filter((p) => p.status !== "hidden" && p.status !== "merged");
  for (const p of [...visible].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, input.maxProjects ?? 5)) {
    if (toMs(p.firstActivity) - startMs > 14 * DAY_MS) out.push({ id: stableId("tl", "start", p.id), date: p.firstActivity, label: `First activity on ${p.name}`, kind: "project-start", refId: p.id });
    const peak = Object.entries(p.activityByMonth).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (peak && peak[1] > 0) {
      const [y, m] = peak[0].split("-");
      out.push({
        id: stableId("tl", "peak", p.id),
        date: zonedStartOfDay(`${peak[0]}-01`, input.timeZone).toISOString(),
        label: `${p.name} peaked in ${MONTH_NAMES[Number(m) - 1]} ${y}`,
        kind: "project-peak",
        refId: p.id,
      });
    }
  }
  const newByMonth = new Map<string, Collaborator[]>();
  for (const c of input.collaborators) {
    if (!c.isNew) continue;
    const k = input.monthOf(c.firstInteraction);
    let l = newByMonth.get(k);
    if (!l) newByMonth.set(k, (l = []));
    l.push(c);
  }
  for (const [month, list] of newByMonth) {
    list.sort((a, b) => a.firstInteraction.localeCompare(b.firstInteraction) || a.displayName.localeCompare(b.displayName));
    const names = list.slice(0, 3).map((c) => c.displayName);
    const more = list.length > 3 ? ` and ${list.length - 3} more` : "";
    out.push({
      id: stableId("tl", "new", month),
      date: list[0]!.firstInteraction,
      label: `${list.length === 1 ? "New collaborator" : "New collaborators"}: ${names.join(", ")}${more}`,
      kind: "new-collaborator",
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id));
}
