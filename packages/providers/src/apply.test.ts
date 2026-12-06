import type { IntelligencePatch, WrappedSlide } from "@workwrapped/schema";
import { WrappedReport } from "@workwrapped/schema";
import { describe, expect, it, vi } from "vitest";
import { applyPatch, PatchValidationError, scoreAddedEvent } from "./apply";
import { deepFreeze, makeReport, patchFor } from "./testing/report";

const NOW = () => new Date("2026-12-06T12:00:00.000Z");
const ctx = { businessImpact: 0.9, personalContribution: 0.8, strategicSignificance: 0.7, outcome: 0.9, stakeholderRelevance: 0.6, corroboration: 0.7, novelty: 0.5, total: 0.77 };

describe("applyPatch", () => {
  it("is immutable and bumps version, patch ids, providers, costs and updatedAt", () => {
    const report = deepFreeze(makeReport());
    const before = JSON.stringify(report);
    const patch = patchFor(report, {
      cost: { id: "c1", runId: "run-1", provider: "copilot-chat-api", unit: "requests", quantity: 3, estimatedGbp: 0, observed: false, notes: "", at: "2026-12-06T09:00:00.000Z" },
      operations: [{ op: "update-event", eventId: "e-beacon", changes: { confidence: "likely" }, addEvidenceIds: [], rationale: "r" }],
    }) as IntelligencePatch;
    const next = applyPatch(report, patch, { now: NOW });
    expect(JSON.stringify(report)).toBe(before);
    expect(next).not.toBe(report);
    expect(next.version).toBe(3);
    expect(next.appliedPatchIds).toEqual(["patch-1"]);
    expect(next.providersApplied).toEqual(["analytics", "copilot-chat-api"]);
    expect(next.costs.map((c) => c.id)).toEqual(["c1"]);
    expect(next.updatedAt).toBe("2026-12-06T12:00:00.000Z");
    expect(() => WrappedReport.parse(next)).not.toThrow();
  });

  it("stamps provider + provenance on changed events, merges evidence and uses contextual importance", () => {
    const report = makeReport();
    const patch = patchFor(report, {
      provider: "copilot-retrieval-api",
      evidence: [{ id: "ev-new", sourceType: "files", sourceId: "x", authorRelationship: "other", occurredAt: "2026-06-21T00:00:00.000Z", lastVerifiedAt: "2026-12-06T00:00:00.000Z", provider: "copilot-retrieval-api", link: "https://contoso.sharepoint.com/x.docx" }],
      operations: [{ op: "update-event", eventId: "e-workshop", changes: { verification: "corroborated", contextualScores: ctx, date: "2026-10-01T09:00:00.000Z" }, addEvidenceIds: ["ev-new"], rationale: "r" }],
    }) as IntelligencePatch;
    const next = applyPatch(report, patch, { now: NOW });
    const e = next.events.find((x) => x.id === "e-workshop");
    expect(e).toMatchObject({ provider: "copilot-retrieval-api", provenance: "included-ai", verification: "corroborated", importance: 0.77, month: "2026-10", evidenceIds: ["ev-meet-1", "ev-new"], sourceTypes: ["calendar", "files"] });
    expect(next.evidence.some((x) => x.id === "ev-new")).toBe(true);
    expect(next.events.find((x) => x.id === "e-atlas")?.provider).toBe("analytics"); // untouched
  });

  it("scores added events deterministically when scores are absent", () => {
    const report = makeReport();
    const patch = patchFor(report, {
      provider: "cowork",
      operations: [
        {
          op: "add-event",
          rationale: "r",
          event: { id: "e-new", date: "2026-07-01T10:00:00.000Z", month: "2026-01", type: "launch", title: "Beacon pilot launched", description: "Pilot", assertion: "completed", contribution: "led", evidenceIds: ["ev-file-1", "ev-mail-2"], confidence: "likely", verification: "corroborated", provider: "cowork", provenance: "premium-ai", clusterKey: "k", projectId: "p-beacon" },
        },
      ],
    }) as IntelligencePatch;
    const next = applyPatch(report, patch, { now: NOW });
    const e = next.events.find((x) => x.id === "e-new");
    const expected = scoreAddedEvent({ type: "launch", contribution: "led", sourceTypes: ["files", "mail-received"], projectId: "p-beacon", quantities: [] }, report);
    // 0.25*0.8 + 0.2*1 + 0.2*(2/3) + 0.15*0.6 + 0.1*0.2 + 0.1*0.5 = 0.693
    expect(expected.total).toBeCloseTo(0.693, 3);
    expect(e).toMatchObject({ scores: expected, importance: expected.total, provenance: "premium-ai", month: "2026-07" });
  });

  it("marks rejected events and applies narrative / project operations", () => {
    const report = makeReport();
    const patch = patchFor(report, {
      operations: [
        { op: "reject-event", eventId: "e-kudos", reason: "Duplicate of the workshop", contradictingEvidenceIds: [] },
        { op: "rename-project", projectId: "p-beacon", name: "Beacon Phase 2", summary: "Approval and pilot", rationale: "r" },
        { op: "set-narrative", section: "project-story", refId: "p-atlas", text: "Atlas shipped on time." },
        { op: "set-narrative", section: "looking-ahead", text: "Beacon rollout." },
      ],
    }) as IntelligencePatch;
    const next = applyPatch(report, patch, { now: NOW });
    expect(next.events.find((e) => e.id === "e-kudos")).toMatchObject({ verification: "rejected", provider: "copilot-chat-api" });
    expect(next.projects.find((p) => p.id === "p-beacon")).toMatchObject({ name: "Beacon Phase 2", aliases: ["Beacon"], provenance: "included-ai" });
    expect(next.narrative.projectStories["p-atlas"]).toMatchObject({ text: "Atlas shipped on time.", provider: "copilot-chat-api", provenance: "included-ai" });
    expect(next.narrative.lookingAhead).toHaveLength(1);
  });

  it("replans slides from the patched report", () => {
    const report = makeReport();
    const slide = { id: "s", order: 0, palette: "ember", headline: "Hi", scene: "intro", data: { firstName: "Megan", periodLabel: "2026", tagline: "t" } } as unknown as WrappedSlide;
    const replan = vi.fn(() => [slide]);
    const next = applyPatch(report, patchFor(report) as IntelligencePatch, { replan, now: NOW });
    expect(replan).toHaveBeenCalledWith(expect.objectContaining({ version: 3 }));
    expect(next.slides).toEqual([slide]);
  });

  it("refuses invalid patches", () => {
    const report = makeReport();
    expect(() => applyPatch(report, patchFor(report, { basedOnVersion: 0 }) as IntelligencePatch)).toThrow(PatchValidationError);
  });
});
