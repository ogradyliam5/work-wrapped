import { type CostRecord, type IntelligencePatch, type ProviderId, stableId, type WrappedReport } from "@workwrapped/schema";
import { type CostEstimate, type IntelligenceProvider, PREMIUM_PROVIDERS } from "./types";

/** "licence-only": only licence-included capabilities (no metered spend) may run. */
export type RuntimeMode = "licence-only" | "premium-enabled";

export const DEFAULT_TARGET_BUDGET_GBP = 3;
export const HARD_CEILING_GBP = 5;

export type PolicyCode = "unknown-provider" | "licence-only" | "premium-limit" | "over-budget" | "provider-mismatch";

export class ProviderPolicyError extends Error {
  constructor(
    readonly code: PolicyCode,
    message: string,
  ) {
    super(message);
    this.name = "ProviderPolicyError";
  }
}

export interface RegistryOptions {
  runtime?: RuntimeMode;
  /** Default per-report budget (GBP). */
  targetBudgetGbp?: number;
  /** Absolute per-report ceiling (GBP); never exceeded, even with `force`. */
  hardCeilingGbp?: number;
  now?: () => Date;
}

export interface RunOptions {
  /** Allow a second premium provider on the same report (still bounded by the hard ceiling). */
  force?: boolean;
  /** Budget for the report (GBP); defaults to the target and is clamped to the hard ceiling. */
  budgetGbp?: number;
  signal?: AbortSignal;
  runId?: string;
}

export type PolicyDecision = { ok: true; provider: IntelligenceProvider; estimate: CostEstimate; availableGbp: number; spentGbp: number } | { ok: false; code: PolicyCode; reason: string };

export interface RunResult {
  patch: IntelligencePatch;
  cost: CostRecord;
  estimate: CostEstimate;
}

/** Holds providers and enforces licence, single-premium and budget rules; records a CostRecord per run. */
export class ProviderRegistry {
  private readonly providers = new Map<ProviderId, IntelligenceProvider>();
  /** Costs recorded by this registry, across reports. */
  readonly costs: Array<CostRecord & { reportId: string }> = [];
  readonly runtime: RuntimeMode;
  readonly targetBudgetGbp: number;
  readonly hardCeilingGbp: number;
  private readonly now: () => Date;

  constructor(opts: RegistryOptions = {}) {
    this.runtime = opts.runtime ?? "licence-only";
    this.hardCeilingGbp = opts.hardCeilingGbp ?? HARD_CEILING_GBP;
    this.targetBudgetGbp = Math.min(opts.targetBudgetGbp ?? DEFAULT_TARGET_BUDGET_GBP, this.hardCeilingGbp);
    this.now = opts.now ?? (() => new Date());
  }

  register(provider: IntelligenceProvider): this {
    this.providers.set(provider.id, provider);
    return this;
  }

  get(id: ProviderId): IntelligenceProvider | undefined {
    return this.providers.get(id);
  }

  list(): IntelligenceProvider[] {
    return [...this.providers.values()];
  }

  /** Spend already attributed to the report (report.costs + runs recorded here but not yet applied). */
  spentOn(report: WrappedReport): number {
    const ids = new Set(report.costs.map((c) => c.id));
    const fromReport = report.costs.reduce((n, c) => n + c.estimatedGbp, 0);
    const pending = this.costs.filter((c) => c.reportId === report.reportId && !ids.has(c.id)).reduce((n, c) => n + c.estimatedGbp, 0);
    return fromReport + pending;
  }

  premiumProvidersUsed(report: WrappedReport): ProviderId[] {
    const used = new Set<ProviderId>();
    for (const p of report.providersApplied) if (PREMIUM_PROVIDERS.has(p)) used.add(p);
    for (const c of report.costs) if (PREMIUM_PROVIDERS.has(c.provider)) used.add(c.provider);
    for (const c of this.costs) if (c.reportId === report.reportId && PREMIUM_PROVIDERS.has(c.provider)) used.add(c.provider);
    return [...used];
  }

  /** Dry-run of every policy rule (no provider call). */
  check(id: ProviderId, report: WrappedReport, opts: Pick<RunOptions, "force" | "budgetGbp"> = {}): PolicyDecision {
    const provider = this.providers.get(id);
    if (!provider) return { ok: false, code: "unknown-provider", reason: `No provider registered for ${id}` };
    const premium = provider.tier === "premium" || PREMIUM_PROVIDERS.has(id);
    if (premium && this.runtime === "licence-only") return { ok: false, code: "licence-only", reason: `${id} is a premium (metered) provider and this runtime is licence-only` };
    if (premium) {
      const others = this.premiumProvidersUsed(report).filter((p) => p !== id);
      if (others.length && !opts.force) return { ok: false, code: "premium-limit", reason: `Only one premium provider per report (already used: ${others.join(", ")}). Pass force to override.` };
    }
    const estimate = provider.estimateCost(report);
    const spentGbp = this.spentOn(report);
    const budget = Math.min(opts.budgetGbp ?? this.targetBudgetGbp, this.hardCeilingGbp);
    const availableGbp = Math.max(0, Math.round((budget - spentGbp) * 100) / 100);
    if (estimate.gbp > availableGbp + 1e-9)
      return { ok: false, code: "over-budget", reason: `Estimated £${estimate.gbp.toFixed(2)} exceeds the remaining budget £${availableGbp.toFixed(2)} (budget £${budget.toFixed(2)}, ceiling £${this.hardCeilingGbp.toFixed(2)}, spent £${spentGbp.toFixed(2)})` };
    return { ok: true, provider, estimate, availableGbp, spentGbp };
  }

  /** Run a provider under policy. Returns its patch (with a CostRecord attached) — the caller validates and applies it. */
  async run(id: ProviderId, report: WrappedReport, opts: RunOptions = {}): Promise<RunResult> {
    const decision = this.check(id, report, opts);
    if (!decision.ok) throw new ProviderPolicyError(decision.code, decision.reason);
    const { provider, estimate, availableGbp } = decision;
    const patch = await provider.enrich(report, { budgetGbp: availableGbp, now: this.now, ...(opts.signal ? { signal: opts.signal } : {}) });
    if (patch.provider !== provider.id) throw new ProviderPolicyError("provider-mismatch", `Provider ${provider.id} returned a patch labelled ${patch.provider}`);
    const at = this.now().toISOString();
    const base = patch.cost;
    const cost: CostRecord = {
      id: base?.id ?? stableId("cost", provider.id, report.reportId, patch.patchId),
      runId: opts.runId ?? base?.runId ?? report.runId,
      provider: provider.id,
      unit: base?.unit ?? (estimate.credits !== undefined ? "copilot-credits" : estimate.gbp > 0 ? "gbp" : "none"),
      quantity: base?.quantity ?? estimate.credits ?? estimate.gbp,
      estimatedGbp: base?.estimatedGbp ?? estimate.gbp,
      observed: base?.observed ?? false,
      notes: base?.notes || estimate.notes,
      at: base?.at ?? at,
    };
    this.costs.push({ ...cost, reportId: report.reportId });
    return { patch: { ...patch, cost }, cost, estimate };
  }
}
