import type { IntelligencePatch, ProviderId, WrappedReport } from "@workwrapped/schema";

export type ProviderTier = "included" | "premium";

/** Premium (metered) providers: at most one per report, <= 8 event ops and <= 4 topics per patch. */
export const PREMIUM_PROVIDERS: ReadonlySet<ProviderId> = new Set<ProviderId>(["cowork", "copilot-harness"]);
export const PREMIUM_MAX_EVENT_OPS = 8;
export const PREMIUM_MAX_TOPICS = 4;

export interface CostEstimate {
  gbp: number;
  credits?: number;
  notes: string;
}

export interface EnrichContext {
  signal?: AbortSignal;
  /** Remaining budget for this call (GBP). Providers must not plan work beyond it. */
  budgetGbp: number;
  now?: () => Date;
}

/**
 * An intelligence provider may only RETURN a patch. It never mutates the report: the patch is
 * validated (validatePatch) and applied (applyPatch) by the caller.
 */
export interface IntelligenceProvider {
  id: ProviderId;
  tier: ProviderTier;
  estimateCost(report: WrappedReport): CostEstimate;
  enrich(report: WrappedReport, ctx: EnrichContext): Promise<IntelligencePatch>;
}

/** Delegated token source for Copilot APIs (same shape as @workwrapped/graph TokenProvider). */
export interface TokenProvider {
  getToken(scopes: string[]): Promise<string>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
