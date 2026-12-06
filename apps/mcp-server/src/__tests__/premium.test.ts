import { describe, expect, it } from "vitest";
import { MockPremiumProvider } from "@workwrapped/providers";
import { ALICE, BOB, harness, sc, seed, textOf } from "./helpers";

describe("premium research tools", () => {
  it("returns a bounded research pack for the caller's report only", async () => {
    const h = harness();
    await seed(h.store, ALICE, "rep_alice");
    const pack = await h.call("get_research_pack", { reportId: "rep_alice" });
    expect(pack.isError).toBeFalsy();
    expect(sc(pack).reportId).toBe("rep_alice");
    const other = await h.call("get_research_pack", { reportId: "rep_alice" }, BOB);
    expect(other.isError).toBe(true);
  });

  it("validates, applies once and then refuses a second premium provider", async () => {
    const h = harness();
    const report = await seed(h.store, ALICE, "rep_alice");
    const patch = await new MockPremiumProvider({ id: "copilot-harness" }).enrich(report, { budgetGbp: 3 });
    const first = await h.call("submit_research_result", { reportId: "rep_alice", patch: patch as unknown as Record<string, unknown> });
    expect(first.isError, textOf(first)).toBeFalsy();
    expect(sc(first).accepted).toBe(true);
    const saved = await h.store.forUser(ALICE).loadReport("rep_alice");
    expect(saved?.providersApplied).toContain("copilot-harness");
    expect(saved!.version).toBeGreaterThan(report.version);

    const again = await new MockPremiumProvider({ id: "cowork" }).enrich(saved!, { budgetGbp: 3 });
    const second = await h.call("submit_research_result", { reportId: "rep_alice", patch: again as unknown as Record<string, unknown> });
    expect(second.isError).toBe(true);
    expect(textOf(second)).toMatch(/already includes premium research/);
  });

  it("rejects non-premium or malformed patches without changing the report", async () => {
    const h = harness();
    const report = await seed(h.store, ALICE, "rep_alice");
    const notPremium = await h.call("submit_research_result", { reportId: "rep_alice", patch: { provider: "copilot-chat-api" } });
    expect(notPremium.isError).toBe(true);
    const malformed = await h.call("submit_research_result", {
      reportId: "rep_alice",
      patch: { schemaVersion: "1.0.0", provider: "cowork", reportId: "rep_alice", operations: [{ op: "update-metric", metricId: "mail.sent", value: 1 }] },
    });
    expect(malformed.isError).toBe(true);
    expect(sc(malformed).accepted).toBe(false);
    const saved = await h.store.forUser(ALICE).loadReport("rep_alice");
    expect(saved?.version).toBe(report.version);
  });

  it("supports rejecting a highlight", async () => {
    const h = harness();
    const report = await seed(h.store, ALICE, "rep_alice");
    const eventId = report.events[0]?.id;
    if (!eventId) return;
    const r = await h.call("save_user_review", { reportId: "rep_alice", eventId, action: "reject" });
    expect(r.isError).toBeFalsy();
    const saved = await h.store.forUser(ALICE).loadReport("rep_alice");
    expect(saved?.events.find((e) => e.id === eventId)?.reviewState).toBe("rejected");
  });

  it("generate_wrapped premium modes return a hand-off, never run research", async () => {
    const h = harness();
    await seed(h.store, ALICE, "rep_alice");
    const cowork = await h.call("generate_wrapped", { mode: "premium-cowork", maxCredits: 300 });
    expect(cowork.isError).toBeFalsy();
    expect(sc(cowork).premiumUrl).toBe("https://wrapped.example/#/report/rep_alice?tab=premium");
    expect(textOf(cowork)).toMatch(/workwrapped-research/);
    const harnessRun = await h.call("generate_wrapped", { mode: "premium-harness" });
    expect(textOf(harnessRun)).toMatch(/WorkWrapped Premium/);
    const saved = await h.store.forUser(ALICE).loadReport("rep_alice");
    expect(saved?.providersApplied).not.toContain("cowork");
    const standard = await h.call("generate_wrapped", { mode: "standard", year: 2026 });
    expect(sc(standard).generateUrl).toBe("https://wrapped.example/#/generate?year=2026&mode=standard");
  });
});
