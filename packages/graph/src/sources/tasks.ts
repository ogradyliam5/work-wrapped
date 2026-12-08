import type { PlannerPlan, PlannerTask, TodoTask, TodoTaskList } from "@microsoft/microsoft-graph-types";
import type { TaskRecord } from "@workwrapped/schema";
import { batchItemError } from "../client";
import { toIanaTimeZone } from "../timezones";
import { dateTimeTimeZoneToIso } from "../util";
import { ceilingNote, inPeriod, parseCursor, type SourceContext, type SourceOutcome } from "./context";

function relevant(t: TaskRecord, ctx: SourceContext): boolean {
  return inPeriod(t.createdAt, ctx) || inPeriod(t.completedAt, ctx) || inPeriod(t.dueAt, ctx);
}

export function normalisePlannerTask(t: PlannerTask, planTitle?: string): TaskRecord | undefined {
  if (!t.id || !t.createdDateTime) return undefined;
  const pct = t.percentComplete ?? 0;
  const record: TaskRecord = {
    kind: "task",
    id: t.id,
    source: "planner",
    title: t.title?.trim() || "(untitled task)",
    createdAt: new Date(t.createdDateTime).toISOString(),
    status: pct >= 100 ? "completed" : pct > 0 ? "inProgress" : "notStarted",
  };
  if (t.completedDateTime) record.completedAt = new Date(t.completedDateTime).toISOString();
  if (t.dueDateTime) record.dueAt = new Date(t.dueDateTime).toISOString();
  if (planTitle) record.containerName = planTitle;
  return record;
}

const TODO_STATUS = new Set(["notStarted", "inProgress", "completed", "waitingOnOthers", "deferred"]);

export function normaliseTodoTask(t: TodoTask, listName?: string): TaskRecord | undefined {
  if (!t.id || !t.createdDateTime) return undefined;
  const zone = (tz: string) => toIanaTimeZone(tz);
  const record: TaskRecord = {
    kind: "task",
    id: t.id,
    source: "todo",
    title: t.title?.trim() || "(untitled task)",
    createdAt: new Date(t.createdDateTime).toISOString(),
    status: (TODO_STATUS.has(t.status ?? "") ? t.status : "notStarted") as TaskRecord["status"],
  };
  const completed = dateTimeTimeZoneToIso(t.completedDateTime, zone);
  const due = dateTimeTimeZoneToIso(t.dueDateTime, zone);
  if (completed) record.completedAt = completed;
  if (due) record.dueAt = due;
  if (listName) record.containerName = listName;
  return record;
}

/** GET /me/planner/tasks (tasks assigned to me) + plan titles via $batch GET /planner/plans/{id}. */
export async function fetchPlannerTasks(ctx: SourceContext): Promise<SourceOutcome> {
  const raw: PlannerTask[] = [];
  let truncated = false;
  // Planner is small: read it in one go and only checkpoint on completion (records and cursor stay consistent).
  for await (const page of ctx.client.pages<PlannerTask>("/me/planner/tasks", ctx.scopes)) {
    raw.push(...page.items);
    if (page.nextLink && raw.length >= ctx.limits.maxTasks) {
      truncated = true;
      ctx.note(`Stopped after ${raw.length} Planner tasks (limit maxTasks).`);
      break;
    }
    if (page.nextLink && ctx.timeUp()) {
      truncated = true;
      ctx.note(ceilingNote(ctx.limits));
      break;
    }
  }
  const planIds = [...new Set(raw.map((t) => t.planId).filter((x): x is string => !!x))];
  const titles = new Map<string, string>();
  if (planIds.length) {
    const res = await ctx.client.batch<PlannerPlan>(planIds.map((id) => ({ id, url: `/planner/plans/${encodeURIComponent(id)}` })), ctx.scopes);
    for (const r of res) if (r.status === 200 && r.body?.title) titles.set(r.id, r.body.title);
  }
  const records = raw
    .map((t) => normalisePlannerTask(t, t.planId ? titles.get(t.planId) : undefined))
    .filter((t): t is TaskRecord => !!t && relevant(t, ctx));
  ctx.emit(records);
  return { count: records.length, truncated, partial: false, exhaustive: !truncated };
}

/** GET /me/todo/lists, then each list's tasks ($batch for first pages, nextLinks followed per list). */
export async function fetchTodoTasks(ctx: SourceContext): Promise<SourceOutcome> {
  const state = parseCursor<{ done: string[] }>(ctx.checkpoint.cursor) ?? { done: [] };
  const lists: TodoTaskList[] = [];
  for await (const page of ctx.client.pages<TodoTaskList>("/me/todo/lists", ctx.scopes)) lists.push(...page.items);
  const pending = lists.filter((l) => l.id && !state.done.includes(l.id));
  let count = 0;
  let partial = false;
  let truncated = false;
  const first = await ctx.client.batch<{ value?: TodoTask[]; "@odata.nextLink"?: string }>(
    pending.map((l) => ({ id: l.id as string, url: `/me/todo/lists/${encodeURIComponent(l.id as string)}/tasks` })),
    ctx.scopes,
  );
  for (const r of first) {
    const list = pending.find((l) => l.id === r.id);
    const name = list?.displayName ?? undefined;
    if (r.status !== 200) {
      if (r.status === 403 && first.every((x) => x.status === 403)) throw batchItemError(r, "/me/todo/lists/{id}/tasks");
      partial = true;
      ctx.note(`To Do list "${name ?? r.id}": HTTP ${r.status}.`);
      continue;
    }
    const raw: TodoTask[] = [...(r.body?.value ?? [])];
    let next = r.body?.["@odata.nextLink"];
    while (next && count + raw.length < ctx.limits.maxTasks && !ctx.timeUp()) {
      const page = await ctx.client.get<{ value?: TodoTask[]; "@odata.nextLink"?: string }>(next, ctx.scopes);
      raw.push(...(page.value ?? []));
      next = page["@odata.nextLink"];
    }
    if (next) {
      truncated = true;
      ctx.note(ctx.timeUp() ? ceilingNote(ctx.limits) : `To Do list "${name ?? r.id}": stopped early (limit maxTasks).`);
    }
    const records: TaskRecord[] = [];
    for (const t of raw) {
      const rec = normaliseTodoTask(t, name);
      if (rec && relevant(rec, ctx)) records.push(rec);
    }
    state.done.push(r.id);
    ctx.checkpoint.cursor = JSON.stringify(state);
    ctx.emit(records);
    count += records.length;
  }
  return { count, truncated, partial, exhaustive: !truncated };
}
