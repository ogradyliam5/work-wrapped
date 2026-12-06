import type { IntelligencePatch, ProviderId, WrappedReport } from "@workwrapped/schema";
import { describe, expect, it } from "vitest";
import { applyPatch } from "./apply";
import { MockPremiumProvider } from "./mock-premium";
import { ProviderPolicyError, ProviderRegistry } from "./registry";
import { makeReport, patchFor } from "./testing/report";
import type { IntelligenceProvider } from "./types";

function stub(id: ProviderId, tier: "included" | "premium", gbp: number, label: ProviderId = id): IntelligenceProvider & { calls: number } {
  return {
    id,
    tier,
    calls: 0,
    estimateCost: () => ({ gbp, notes: `stub ${id}` }),
    async enrich(report: WrappedReport) {
      this.calls++;
      return patchFor(report, { provider: label, patchId: `patch-${id}` }) as IntelligencePatch;
    },
  };
}

const NOW = () => new Date("2026-12-06T12:00:00.000Z");

describe("ProviderRegistry", () => {
  it("never invokes premium providers in a licence-only runtime", async () => {
    const premium = stub("cowork", "premium", 0.5);
    const reg = new ProviderRegistry({ now: NOW }).register(premium).register(stub("copilot-chat-api", "included", 0));
    await expect(reg.run("cowork", makeReport())).rejects.toMatchObject({ code: "licence-only" });
    expect(premium.calls).toBe(0);
    await expect(reg.run("copilot-chat-api", makeReport())).resolves.toBeTruthy();
  });

  it("allows at most one premium provider per report unless forced", async () => {
    const reg = new ProviderRegistry({ runtime: "premium-enabled", now: NOW }).register(stub("cowork", "premium", 0.5)).register(stub("copilot-harness", "premium", 0.5));
    const report = makeReport({ providersApplied: ["analytics", "cowork"] });
    expect(reg.check("copilot-harness", report)).toMatchObject({ ok: false, code: "premium-limit" });
    expect(reg.check("cowork", report).ok).toBe(true); // same premium provider may run again
    await expect(reg.run("copilot-harness", report, { force: true })).resolves.toBeTruthy();
    // A pending (not yet applied) premium run recorded by the registry also counts.
    const reg2 = new ProviderRegistry({ runtime: "premium-enabled", now: NOW }).register(stub("cowork", "premium", 0.5)).register(stub("copilot-harness", "premium", 0.5));
    const fresh = makeReport();
    await reg2.run("cowork", fresh);
    await expect(reg2.run("copilot-harness", fresh)).rejects.toBeInstanceOf(ProviderPolicyError);
  });

  it("refuses estimates above the budget (default £3, hard ceiling £5)", () => {
    const reg = new ProviderRegistry({ runtime: "premium-enabled", now: NOW }).register(stub("cowork", "premium", 3.5));
    const report = makeReport();
    expect(reg.check("cowork", report)).toMatchObject({ ok: false, code: "over-budget" });
    expect(reg.check("cowork", report, { budgetGbp: 4 }).ok).toBe(true);
    expect(reg.check("cowork", report, { budgetGbp: 50, force: true })).toMatchObject({ ok: true, availableGbp: 5 });
    const spent = makeReport({ costs: [{ id: "c0", runId: "r", provider: "copilot-chat-api", unit: "gbp", quantity: 2, estimatedGbp: 2, observed: true, notes: "", at: "2026-12-01T00:00:00.000Z" }] });
    expect(reg.check("cowork", spent, { budgetGbp: 5 })).toMatchObject({ ok: false, code: "over-budget" });
  });

  it("records a CostRecord and attaches it to the returned patch", async () => {
    const reg = new ProviderRegistry({ runtime: "premium-enabled", now: NOW }).register(new MockPremiumProvider());
    const report = makeReport();
    const { patch, cost, estimate } = await reg.run("cowork", report, { runId: "run-9" });
    expect(cost).toMatchObject({ provider: "cowork", runId: "run-9", estimatedGbp: estimate.gbp, observed: false });
    expect(cost.notes).toMatch(/SIMULATED/);
    expect(patch.cost).toEqual(cost);
    expect(reg.costs).toHaveLength(1);
    const next = applyPatch(report, patch, { now: NOW });
    expect(next.costs.map((c) => c.id)).toEqual([cost.id]);
    expect(reg.spentOn(next)).toBeCloseTo(estimate.gbp, 5); // not double counted once applied
  });

  it("rejects patches labelled with another provider", async () => {
    const reg = new ProviderRegistry({ now: NOW }).register(stub("copilot-chat-api", "included", 0, "copilot-retrieval-api"));
    await expect(reg.run("copilot-chat-api", makeReport())).rejects.toMatchObject({ code: "provider-mismatch" });
    expect(reg.check("cowork", makeReport())).toMatchObject({ ok: false, code: "unknown-provider" });
  });
});
