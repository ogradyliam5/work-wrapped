import { buildContext, type MetricView, type PlanContext } from "./context";
import { formatNumber } from "./format";
import type { StoryMetricKey } from "./metrics";
import { collaboratorCount, newCollaboratorCount } from "./scenes/people";
import type { ReportInput, SummaryStat } from "./types";

/** Where a summary stat comes from. People and projects count as one source. */
export type SummarySource = "people" | "meetings" | "mail" | "chat" | "files" | "tasks" | "channels";

/**
 * Sources in priority order. The card is source-diverse: every source with a value gets one
 * stat before any source gets a second, so a busy people section can't crowd out files.
 */
export const SUMMARY_SOURCES: readonly SummarySource[] = ["people", "meetings", "mail", "chat", "files", "tasks", "channels"];

const STAT_DEFS: ReadonlyArray<{ key: StoryMetricKey; label: string; source: SummarySource }> = [
  { key: "meetingHours", label: "Hours of scheduled meetings", source: "meetings" },
  { key: "mailSent", label: "Emails sent", source: "mail" },
  { key: "chatSent", label: "Chat messages sent", source: "chat" },
  { key: "filesTouched", label: "Files created or edited", source: "files" },
  { key: "tasksCompleted", label: "Tasks completed", source: "tasks" },
  { key: "channelPosts", label: "Channel posts", source: "channels" },
];

/** A summary number: lower bounds round down ("11+" for 11.8, never "12+"), estimates read "~". */
export function display(value: number, view: Pick<MetricView, "lowerBound" | "estimate"> | undefined, locale: string): string {
  const whole = view?.lowerBound && !view.estimate ? Math.floor(value) : Math.round(value);
  const v = formatNumber(value < 10 && !view?.estimate ? value : whole, locale);
  if (view?.lowerBound) return `${v}+`;
  if (view?.estimate) return `~${v}`;
  return v;
}

type Candidate = SummaryStat & { source: SummarySource };

export function summaryStatsFromContext(ctx: PlanContext, max = 6): SummaryStat[] {
  const candidates: Candidate[] = [];
  const people = collaboratorCount(ctx);
  if (people.count > 0) candidates.push({ label: "People you worked with", value: display(people.count, people.view, ctx.locale), source: "people" });
  const fresh = newCollaboratorCount(ctx);
  if (fresh.count >= 3) candidates.push({ label: "New collaborators", value: display(fresh.count, fresh.view, ctx.locale), source: "people" });
  if (ctx.projects.length > 0) candidates.push({ label: "Projects", value: formatNumber(ctx.projects.length, ctx.locale), source: "people" });
  for (const d of STAT_DEFS) {
    const view = ctx.metric(d.key);
    if (!view || view.value <= 0) continue;
    candidates.push({ label: d.label, value: display(view.value, view, ctx.locale), source: d.source });
  }

  // Round-robin over sources: the n-th stat of a source is only taken once every source
  // with an n-th stat has had its turn.
  const picked = new Set<Candidate>();
  for (let round = 0; picked.size < max; round++) {
    let any = false;
    for (const source of SUMMARY_SOURCES) {
      const c = candidates.filter((x) => x.source === source)[round];
      if (!c) continue;
      any = true;
      if (picked.size < max) picked.add(c);
    }
    if (!any) break;
  }
  // Shown grouped by source, in priority order.
  return candidates.filter((c) => picked.has(c)).map(({ label, value }) => ({ label, value }));
}

/**
 * Up to six headline stats for the summary card, formatted for the user's locale.
 * Lower-bound figures carry a "+" ("386+"), estimates a "~". Only sources that were
 * available contribute; nothing is padded. Each source (people and projects, meetings,
 * mail, chat, files, tasks, channels) gets at most one stat before any gets a second.
 */
export function buildSummaryStats(report: ReportInput): SummaryStat[] {
  return summaryStatsFromContext(buildContext(report));
}
