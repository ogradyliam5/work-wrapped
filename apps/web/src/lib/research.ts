import { applyPatch, buildCoworkHandoff, importHandoffResult, MockPremiumProvider } from "@workwrapped/providers";
import { planSlides } from "@workwrapped/story";
import type { WrappedReport } from "@workwrapped/schema";

/** Premium research hand-offs, used by the report hub only (kept out of the generation engine). */

/** Simulated premium research for the demo only; clearly labelled in the UI. */
export async function runSimulatedPremium(report: WrappedReport): Promise<WrappedReport> {
  const provider = new MockPremiumProvider();
  const patch = await provider.enrich(report, { budgetGbp: 0 });
  return applyPatch(report, patch, { replan: (r) => planSlides(r) });
}

export function coworkPack(report: WrappedReport) {
  return buildCoworkHandoff(report);
}

/** Validates and applies a Cowork / Premium-agent result. Throws a readable error when rejected. */
export function importPatch(report: WrappedReport, json: string): WrappedReport {
  const result = importHandoffResult(report, json, { replan: (r: WrappedReport) => planSlides(r) });
  if (!result.ok) throw new Error(`The research result was rejected: ${result.errors.slice(0, 4).join("; ")}`);
  return result.report;
}
