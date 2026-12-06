import type { Archetype, Provenance, SourceType } from "@workwrapped/schema";
import type { PlanContext } from "../context";
import type { MomentPlan } from "../moments";

/** Everything a scene builder may read. Builders are pure: same env in, same draft out. */
export interface SceneEnv {
  ctx: PlanContext;
  plan: MomentPlan;
  archetype?: { value: Archetype; provenance: Provenance[] };
}

/** Human names for sources, used in coverage footnotes. */
export const SOURCE_NAMES: Record<SourceType, string> = {
  "mail-sent": "email",
  "mail-received": "email",
  calendar: "calendar",
  "teams-chat": "Teams chats",
  "teams-channel": "Teams channels",
  files: "files",
  planner: "Planner",
  todo: "To Do",
  transcript: "meeting transcripts",
};

export const round = (n: number, dp = 3) => Math.round(n * 10 ** dp) / 10 ** dp;
