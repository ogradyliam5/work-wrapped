import { clamp01, type ContextualScores, type EventCandidate, type IntelligencePatch, type PatchOperation, stableId, type WrappedReport } from "@workwrapped/schema";
import { cap, newPatch, projectName, raiseConfidence, researchCandidates } from "./common";
import { PREMIUM_MAX_TOPICS } from "./types";
import type { CostEstimate, EnrichContext, IntelligenceProvider } from "./types";

export const SIMULATED_NOTE = "SIMULATED: produced offline by MockPremiumProvider (deterministic stand-in). No real Cowork / Copilot research was performed.";

export interface MockPremiumOptions {
  /** Which premium provider to impersonate in tests/demos (default "cowork"). */
  id?: "cowork" | "copilot-harness";
  /** Candidates researched (default 4, never more than 8). */
  maxCandidates?: number;
  /** Simulated GBP per candidate for budget tests/demos (default 0.35, plus a 0.20 base). */
  gbpPerCandidate?: number;
}

function contextualFrom(e: EventCandidate): ContextualScores {
  const s = e.scores;
  const r = (n: number) => Math.round(clamp01(n) * 1000) / 1000;
  const parts = {
    businessImpact: r(0.5 * s.quantitative + 0.5 * s.milestone),
    personalContribution: r(s.contribution),
    strategicSignificance: r(s.projectRelevance),
    outcome: r(s.milestone),
    stakeholderRelevance: r(0.25 + 0.5 * s.corroboration),
    corroboration: r(s.corroboration),
    novelty: r(s.uniqueness),
  };
  const values = Object.values(parts);
  return { ...parts, total: r(values.reduce((a, b) => a + b, 0) / values.length) };
}

/**
 * Deterministic, offline stand-in for the premium providers (Cowork skill / Copilot harness agent).
 * For tests and demos only: every patch, rationale and uncertainty says it is SIMULATED, and it never
 * raises confidence beyond "likely" (it has no new evidence).
 */
export class MockPremiumProvider implements IntelligenceProvider {
  readonly id: "cowork" | "copilot-harness";
  readonly tier = "premium" as const;

  constructor(private readonly opts: MockPremiumOptions = {}) {
    this.id = opts.id ?? "cowork";
  }

  private candidates(report: WrappedReport): EventCandidate[] {
    return researchCandidates(report, Math.min(8, this.opts.maxCandidates ?? 4));
  }

  estimateCost(report: WrappedReport): CostEstimate {
    const n = this.candidates(report).length;
    const gbp = n ? Math.round((0.2 + n * (this.opts.gbpPerCandidate ?? 0.35)) * 100) / 100 : 0;
    return { gbp, credits: n * 40, notes: `SIMULATED estimate for ${n} research candidate(s); MockPremiumProvider makes no network calls and spends nothing.` };
  }

  async enrich(report: WrappedReport, ctx: EnrichContext): Promise<IntelligencePatch> {
    const now = ctx.now?.() ?? new Date();
    const estimate = this.estimateCost(report);
    const chosen = estimate.gbp <= ctx.budgetGbp + 1e-9 ? this.candidates(report) : [];
    const operations: PatchOperation[] = chosen.map((e) => {
      const confidence = raiseConfidence(e.confidence);
      const uncertainties = [...e.uncertainties.slice(0, 7), "Simulated premium research (MockPremiumProvider): nothing was independently verified."].map((u) => cap(u, 300));
      return {
        op: "update-event",
        eventId: e.id,
        changes: { ...(confidence !== e.confidence ? { confidence } : {}), uncertainties, contextualScores: contextualFrom(e) },
        addEvidenceIds: [],
        rationale: cap(`SIMULATED ${this.id} research: deterministic contextual scoring from existing deterministic scores; no new evidence.`, 600),
      };
    });
    const topics = [...new Set(chosen.map((e) => projectName(report, e.projectId) ?? e.title))].slice(0, PREMIUM_MAX_TOPICS).map((t) => `Simulated research: ${cap(t, 80)}`);
    return newPatch(report, this.id, now, {
      operations,
      topics,
      cost: {
        id: stableId("cost", this.id, report.reportId, now.toISOString()),
        runId: report.runId,
        provider: this.id,
        unit: "copilot-credits",
        quantity: chosen.length ? (estimate.credits ?? 0) : 0,
        estimatedGbp: chosen.length ? estimate.gbp : 0,
        observed: false,
        notes: `SIMULATED cost (no spend). ${estimate.notes}`,
        at: now.toISOString(),
      },
      notes: chosen.length ? SIMULATED_NOTE : `${SIMULATED_NOTE} Skipped: estimate exceeds the budget.`,
    });
  }
}
