import { describe, expect, it } from "vitest";
import { buildCoworkHandoff, buildHarnessRequest, importHandoffResult, type ResearchPack } from "./handoff";
import { MockPremiumProvider } from "./mock-premium";
import { makeReport } from "./testing/report";
import { validatePatch } from "./validate";

const NOW = () => new Date("2026-12-06T12:00:00.000Z");

describe("research handoff", () => {
  it("builds a minimal private pack of weak-confidence candidates and their evidence only", () => {
    const report = makeReport();
    const h = buildCoworkHandoff(report);
    expect(h.fileName).toBe("workwrapped-rep-2026-v2-cowork-pack.json");
    const pack = JSON.parse(h.ledgerJson) as ResearchPack;
    expect(pack).toMatchObject({ kind: "workwrapped.research-pack", provider: "cowork", reportId: "rep-2026", basedOnVersion: 2, period: { label: "2026", timeZone: "Europe/Dublin" } });
    expect(pack.candidates.map((c) => c.id)).toEqual(["e-beacon", "e-workshop", "e-kudos"]); // by importance; strong + hidden excluded
    expect(pack.candidates.length).toBeLessThanOrEqual(8);
    expect(pack.evidence.map((e) => e.id).sort()).toEqual(["ev-chat-2", "ev-file-1", "ev-mail-2", "ev-meet-1"]);
    expect(pack.projects.map((p) => p.name)).toEqual(["Atlas", "Beacon"]);
    expect(pack.contract.skeleton).toMatchObject({ reportId: "rep-2026", basedOnVersion: 2, provider: "cowork" });
    expect(pack.contract.limits).toEqual({ maxEventOperations: 8, maxTopics: 4, maxEvidence: 80 });
    expect(h.instructions).toMatch(/ONLY the JSON patch/);
    expect(h.ledgerJson).not.toContain("collaborators");

    const harness = buildHarnessRequest(report);
    expect(JSON.parse(harness.ledgerJson)).toMatchObject({ provider: "copilot-harness" });
    expect(harness.instructions).toMatch(/WorkWrapped Premium/);
  });

  it("imports a valid result (validate + apply) and rejects bad ones", () => {
    const report = makeReport();
    const result = JSON.stringify({
      schemaVersion: "1.0.0",
      patchId: "cowork-1",
      reportId: "rep-2026",
      basedOnVersion: 2,
      provider: "cowork",
      createdAt: "2026-12-06T10:00:00Z",
      topics: ["Beacon approval"],
      evidence: [{ id: "ev-cw-1", sourceType: "mail-received", sourceId: "AAMk-9", title: "Beacon phase 2 – approved", authorRelationship: "recipient", occurredAt: "2026-06-19T16:00:00Z", lastVerifiedAt: "2026-12-06T10:00:00Z", provider: "cowork" }],
      operations: [{ op: "update-event", eventId: "e-beacon", changes: { confidence: "confirmed", verification: "verified" }, addEvidenceIds: ["ev-cw-1"], rationale: "Formal approval email found." }],
    });
    const ok = importHandoffResult(report, result, { now: NOW, expectedProvider: "cowork" });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.report.version).toBe(3);
    expect(ok.report.events.find((e) => e.id === "e-beacon")).toMatchObject({ confidence: "confirmed", verification: "verified", provenance: "premium-ai" });

    expect(importHandoffResult(report, "{not json")).toMatchObject({ ok: false, errors: [expect.stringMatching(/not valid JSON/)] });
    expect(importHandoffResult(report, result, { expectedProvider: "copilot-harness" })).toMatchObject({ ok: false });
    expect(importHandoffResult(ok.report, result)).toMatchObject({ ok: false }); // stale + already applied
  });
});

describe("MockPremiumProvider", () => {
  it("is deterministic, clearly simulated, bounded and never confirms", async () => {
    const report = makeReport();
    const provider = new MockPremiumProvider({ id: "copilot-harness" });
    const a = await provider.enrich(report, { budgetGbp: 3, now: NOW });
    const b = await provider.enrich(report, { budgetGbp: 3, now: NOW });
    expect(a).toEqual(b);
    expect(a.provider).toBe("copilot-harness");
    expect(a.notes).toMatch(/^SIMULATED/);
    expect(a.cost?.notes).toMatch(/SIMULATED/);
    expect(a.operations.length).toBeGreaterThan(0);
    expect(a.operations.length).toBeLessThanOrEqual(8);
    expect(a.topics.length).toBeLessThanOrEqual(4);
    for (const op of a.operations) {
      expect(op.op).toBe("update-event");
      if (op.op !== "update-event") continue;
      expect(op.changes.confidence).not.toBe("confirmed");
      expect(op.changes.uncertainties?.at(-1)).toMatch(/Simulated premium research/);
      expect(op.rationale).toMatch(/^SIMULATED/);
    }
    expect(validatePatch(report, a).ok).toBe(true);
    expect(provider.estimateCost(report)).toMatchObject({ gbp: 1.25, credits: 120 });
  });

  it("does nothing when the estimate exceeds the budget", async () => {
    const p = await new MockPremiumProvider().enrich(makeReport(), { budgetGbp: 0.1, now: NOW });
    expect(p.operations).toEqual([]);
    expect(p.notes).toMatch(/Skipped/);
  });
});
