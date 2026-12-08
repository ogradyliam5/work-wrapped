import type { Collaborator } from "@workwrapped/schema";
import { monthKey } from "@workwrapped/schema";
import type { PlanContext } from "../context";
import { chooseKicker, chooseLine, completenessNote, footnote, provenanceOf, qualifiedNumber } from "../copy";
import { formatNumber } from "../format";
import type { DraftOf } from "../types";
import { round, type SceneEnv } from "./env";

const byStrength = (a: Collaborator, b: Collaborator) =>
  b.strength - a.strength || b.directInteractions - a.directInteractions || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const byName = (locale: string) => (a: Collaborator, b: Collaborator) =>
  a.displayName.localeCompare(b.displayName, locale) || (a.id < b.id ? -1 : 1);

/**
 * Sustained collaborators: worked together directly in at least four months, with at least
 * ten direct interactions. Selected by consistency, then shown alphabetically (never ranked).
 */
export function regulars(ctx: PlanContext, max = 5): Collaborator[] {
  return ctx.collaborators
    .filter((c) => c.activeMonths >= 4 && c.directInteractions >= 10)
    .sort(byStrength)
    .slice(0, max)
    .sort(byName(ctx.locale));
}

export function collaboratorCount(ctx: PlanContext) {
  const view = ctx.metric("collaboratorsTotal");
  const fromMetric = view ? view.value - ctx.excludedCollaborators.total : 0;
  return { count: Math.max(ctx.collaborators.length, fromMetric), view };
}

export function newCollaboratorCount(ctx: PlanContext) {
  const view = ctx.metric("collaboratorsNew");
  const listed = ctx.collaborators.filter((c) => c.isNew).length;
  const fromMetric = view ? view.value - ctx.excludedCollaborators.new : 0;
  return { count: Math.max(listed, fromMetric), view };
}

const tz = (ctx: PlanContext) => ctx.report.user.timeZone || ctx.report.period.timeZone;

// ---------------------------------------------------------------------------
// circle
// ---------------------------------------------------------------------------

export function circle({ ctx }: SceneEnv): DraftOf<"circle"> | undefined {
  const { count, view } = collaboratorCount(ctx);
  if (count < 5 || ctx.collaborators.length < 3) return undefined;

  const nodes = [...ctx.collaborators].sort(byStrength).slice(0, 24);
  const ids = new Set(nodes.map((c) => c.id));
  const visible = new Set(ctx.collaborators.map((c) => c.id));
  const graph = ctx.report.collaborationGraph;
  const edges = graph.edges
    .filter((e) => e.source !== e.target && ids.has(e.source) && ids.has(e.target))
    .map((e) => ({ source: e.source, target: e.target, weight: round(e.weight) }));
  const communities = graph.communities
    .map((c) => ({ id: c.id, label: c.label, size: c.memberIds.filter((id) => visible.has(id)).length }))
    .filter((c) => c.size > 0 && !ctx.hasExcludedKeyword(c.label))
    .sort((a, b) => b.size - a.size || a.label.localeCompare(b.label));
  const communityIds = new Set(communities.map((c) => c.id));

  const q = { lowerBound: view?.lowerBound, estimate: view?.estimate };
  const N = qualifiedNumber(count, ctx.locale, q, true);
  const n = qualifiedNumber(count, ctx.locale, q);
  const C = formatNumber(communities.length, ctx.locale);

  const headline = chooseLine(ctx.seed, "circle:h", [
    () => `${N} people in your working world`,
    () => `You worked directly with ${n} people`,
    () => (communities.length >= 2 ? `${N} people across ${C} circles of work` : undefined),
  ], null);
  const kicker = chooseKicker(ctx.seed, "circle:k", [() => "Your circle", () => "Who you worked with", () => "Your working world"], null);

  return {
    scene: "circle",
    kicker,
    headline,
    footnote: footnote(
      view?.metric.definition ??
        "People you interacted with directly: one-to-one mail and chat, small meetings and replies. Large invites don't count",
      `Bigger dots mean steadier collaboration across the ${ctx.period.span}, not importance`,
      completenessNote(q),
    ),
    evidenceIds: [],
    provenance: provenanceOf(view?.metric.provenance, "heuristic"),
    shareable: true,
    data: {
      collaboratorCount: count,
      nodes: nodes.map((c) => ({
        id: c.id,
        label: c.displayName,
        weight: round(c.strength),
        ...(c.communityId && communityIds.has(c.communityId) ? { communityId: c.communityId } : {}),
      })),
      edges,
      communities,
    },
  };
}

// ---------------------------------------------------------------------------
// connections
// ---------------------------------------------------------------------------

export function connections({ ctx }: SceneEnv): DraftOf<"connections"> | undefined {
  const people = regulars(ctx);
  if (people.length < 3) return undefined;
  const pw = ctx.period;
  const n = formatNumber(people.length, ctx.locale);

  const headline = chooseLine(ctx.seed, "connections:h", [
    () => `Your steadiest collaborators of ${pw.the}`,
    () => "The regulars, there month after month",
    () => `${n} collaborators, month after month`,
  ], null);
  const kicker = chooseKicker(ctx.seed, "connections:k", [() => "Your regulars", () => "Steady collaborators", () => "Month after month"], null);

  return {
    scene: "connections",
    kicker,
    headline,
    footnote: footnote(
      `Chosen by how consistently you worked together directly across the ${ctx.period.span}: months active and direct interactions`,
      "Shown alphabetically. This isn't a ranking",
    ),
    evidenceIds: [],
    provenance: provenanceOf("heuristic"),
    shareable: true,
    data: {
      people: people.map((c) => ({
        id: c.id,
        name: c.displayName,
        interactions: c.directInteractions,
        activeMonths: c.activeMonths,
        channels: { mail: c.channels.mail, chat: c.channels.chat, meetings: c.channels.meetings },
        since: monthKey(c.firstInteraction, tz(ctx)),
      })),
    },
  };
}

// ---------------------------------------------------------------------------
// new-connections
// ---------------------------------------------------------------------------

export function newConnections({ ctx }: SceneEnv): DraftOf<"new-connections"> | undefined {
  const { count, view } = newCollaboratorCount(ctx);
  if (count < 3) return undefined;

  const listed = ctx.collaborators
    .filter((c) => c.isNew)
    .sort((a, b) => b.directInteractions - a.directInteractions || (a.id < b.id ? -1 : 1))
    .slice(0, 8)
    .sort((a, b) => (a.firstInteraction < b.firstInteraction ? -1 : a.firstInteraction > b.firstInteraction ? 1 : a.displayName.localeCompare(b.displayName, ctx.locale)));

  const q = { lowerBound: view?.lowerBound, estimate: view?.estimate };
  const N = qualifiedNumber(count, ctx.locale, q, true);
  const n = qualifiedNumber(count, ctx.locale, q);

  const headline = chooseLine(ctx.seed, "new-connections:h", [
    () => `${N} new collaborators joined your story`,
    () => `You started working with ${n} new people`,
    () => `${N} new names in your working world`,
  ], null);
  const kicker = chooseKicker(ctx.seed, "new-connections:k", [() => "New faces", () => "Fresh connections", () => "Hello, new people"], null);

  return {
    scene: "new-connections",
    kicker,
    headline,
    footnote: footnote(
      view?.metric.definition ?? "People whose first direct interaction with you happened in this period",
      listed.length ? "Shown in the order you first worked together" : undefined,
      completenessNote(q),
    ),
    evidenceIds: [],
    provenance: provenanceOf(view?.metric.provenance, "heuristic"),
    shareable: true,
    data: {
      count,
      people: listed.map((c) => ({
        id: c.id,
        name: c.displayName,
        firstMonth: monthKey(c.firstInteraction, tz(ctx)),
        interactions: c.directInteractions,
      })),
    },
  };
}
