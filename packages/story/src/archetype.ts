import type { Archetype, EventType } from "@workwrapped/schema";
import { buildContext, type PlanContext } from "./context";
import { formatNumber, joinList, plural } from "./format";
import type { ReportInput } from "./types";

type ArchetypeId = Archetype["id"];

interface Signal {
  id: ArchetypeId;
  score: number;
  basis: string[];
}

const META: Record<ArchetypeId, { label: string; description: string }> = {
  builder: {
    label: "The Builder",
    description: "You turned plans into things people could use. Launches, deployments and go-lives punctuated your year.",
  },
  finisher: {
    label: "The Finisher",
    description: "You got things over the line. Completions, sign-offs and approvals were a steady beat in your year.",
  },
  architect: {
    label: "The Architect",
    description: "You helped shape how things would work. Decisions and design calls were a big part of your year.",
  },
  "problem-solver": {
    label: "The Problem-Solver",
    description: "When something needed untangling, you were in the thick of it. Resolved issues were a recurring thread.",
  },
  connector: {
    label: "The Connector",
    description: "Your working world grew this year, with new collaborators across several different groups.",
  },
  explorer: {
    label: "The Explorer",
    description: "Your year ranged across a wide spread of themes rather than a single lane.",
  },
  orchestrator: {
    label: "The Orchestrator",
    description: "You brought people together: many of the meetings that kept work moving were ones you organised.",
  },
  collaborator: {
    label: "The Collaborator",
    description: "You built steady working rhythms with a core group of people, month after month.",
  },
};

/** Tie-break order when two signals score the same. */
const ORDER: ArchetypeId[] = ["builder", "finisher", "problem-solver", "architect", "connector", "orchestrator", "collaborator", "explorer"];

/** Minimum score for an archetype to be shown at all. Below this the signals are too weak. */
export const ARCHETYPE_THRESHOLD = 0.6;

const DELIVERY: EventType[] = ["go-live", "deployment", "launch", "delivery-milestone"];
const FINISHING: EventType[] = ["completion", "sign-off", "approval", "contract-award"];

/** Scores every archetype from observable, work-only signals. Exported for tests/explainability. */
export function archetypeSignals(ctx: PlanContext): Signal[] {
  const n = (x: number) => formatNumber(x, ctx.locale);
  const strong = ctx.moments.filter((m) => m.strong);
  const countOf = (types: EventType[]) => strong.filter((m) => types.includes(m.event.type)).length;

  const delivery = countOf(DELIVERY);
  const finishing = countOf(FINISHING);
  const decisions = countOf(["decision"]);
  const issues = countOf(["issue-resolution"]);

  const newPeople = Math.max(
    0,
    (ctx.metric("collaboratorsNew")?.value ?? ctx.collaborators.filter((c) => c.isNew).length) - ctx.excludedCollaborators.new,
  );
  const visibleIds = new Set(ctx.collaborators.map((c) => c.id));
  const groups = ctx.report.collaborationGraph.communities.filter(
    (c) => c.memberIds.filter((id) => visibleIds.has(id)).length >= 2,
  ).length;
  const breadthThemes = ctx.themes.filter((t) => t.weight >= 0.05);
  const organised = ctx.metric("meetingsOrganised")?.value ?? 0;
  const tasks = ctx.metric("tasksCompleted")?.value ?? 0;
  const sustained = ctx.collaborators.filter((c) => c.activeMonths >= 6).length;
  const designThemes = ctx.themes.filter((t) => /architect|design/i.test([t.label, ...t.keywords].join(" ")));

  const signals: Signal[] = [];
  if (delivery >= 2) {
    signals.push({ id: "builder", score: Math.min(1, delivery / 4), basis: [`${n(delivery)} launches, deployments or go-lives`] });
  }
  if (finishing >= 2) {
    const basis = [`${n(finishing)} completions, sign-offs or approvals`];
    if (tasks >= 150) basis.push(`${n(tasks)} tasks marked complete`);
    signals.push({ id: "finisher", score: Math.min(1, finishing / 4 + (tasks >= 150 ? 0.2 : 0)), basis });
  }
  if (decisions >= 2) {
    const basis = [`${n(decisions)} recorded decisions`];
    if (designThemes[0]) basis.push(`a recurring “${designThemes[0].label}” theme`);
    signals.push({ id: "architect", score: Math.min(1, decisions / 3 + (designThemes.length ? 0.15 : 0)), basis });
  }
  if (issues >= 2) {
    signals.push({ id: "problem-solver", score: Math.min(1, issues / 3), basis: [`${n(issues)} issues resolved`] });
  }
  if (newPeople >= 10) {
    const basis = [`${n(newPeople)} new collaborators`];
    if (groups >= 2) basis.push(`working across ${n(groups)} groups`);
    signals.push({ id: "connector", score: Math.min(1, newPeople / 25 + groups / 10), basis });
  }
  if (breadthThemes.length >= 6) {
    const names = breadthThemes.slice(0, 3).map((t) => t.label);
    signals.push({
      id: "explorer",
      score: Math.min(1, breadthThemes.length / 8) * 0.9,
      basis: [`${n(breadthThemes.length)} distinct themes, including ${joinList(names)}`],
    });
  }
  if (organised >= 60) {
    signals.push({ id: "orchestrator", score: Math.min(1, organised / 150), basis: [`${n(organised)} meetings you organised`] });
  }
  if (sustained >= 5) {
    signals.push({
      id: "collaborator",
      score: Math.min(1, sustained / 10),
      basis: [`${n(sustained)} ${plural(sustained, "person", "people")} you worked with in six or more months of the year`],
    });
  }
  return signals.sort((a, b) => b.score - a.score || ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
}

export function archetypeFromContext(ctx: PlanContext): Archetype | undefined {
  const best = archetypeSignals(ctx)[0];
  if (!best || best.score < ARCHETYPE_THRESHOLD) return undefined;
  const meta = META[best.id];
  return { id: best.id, label: meta.label, description: meta.description, basis: best.basis };
}

/**
 * Derive a playful work-style archetype from observable work signals only (events,
 * collaboration breadth, themes, organised meetings). Never personality or sensitive
 * inference. Returns undefined when the signals are weak.
 */
export function deriveArchetype(report: ReportInput): Archetype | undefined {
  return archetypeFromContext(buildContext(report));
}
