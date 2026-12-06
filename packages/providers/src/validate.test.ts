import { describe, expect, it } from "vitest";
import { STRIPPED_LINK, validatePatch } from "./validate";
import { EVIDENCE, makeReport, patchFor } from "./testing/report";

const report = makeReport();
const upd = (eventId: string, changes: Record<string, unknown> = {}, addEvidenceIds: string[] = []) => ({ op: "update-event", eventId, changes, addEvidenceIds, rationale: "because" });
const newEvidence = (id: string, extra: Record<string, unknown> = {}) => ({ id, sourceType: "files", sourceId: `src-${id}`, title: "Doc", authorRelationship: "created", occurredAt: "2026-06-11T10:00:00.000Z", lastVerifiedAt: "2026-12-06T00:00:00.000Z", provider: "copilot-retrieval-api", link: `https://contoso.sharepoint.com/sites/x/${id}.docx`, ...extra });
const addEvent = (id: string, extra: Record<string, unknown> = {}) => ({
  op: "add-event",
  rationale: "found it",
  event: { id, date: "2026-07-01T10:00:00.000Z", month: "2026-07", type: "launch", title: "Beacon pilot launched", description: "Pilot launch", assertion: "completed", contribution: "led", evidenceIds: ["ev-file-1"], confidence: "likely", verification: "corroborated", provider: "copilot-chat-api", provenance: "included-ai", clusterKey: id, ...extra },
});

function errorsOf(patch: unknown, opts = {}) {
  const r = validatePatch(report, patch, opts);
  return r.ok ? [] : r.errors;
}

describe("validatePatch", () => {
  it("accepts a well-formed, grounded patch", () => {
    const r = validatePatch(report, patchFor(report, { operations: [upd("e-beacon", { confidence: "likely" }, ["ev-mail-2"])] }));
    expect(r.ok).toBe(true);
  });

  it("rejects schema violations (unknown ops, metric edits, unknown change fields)", () => {
    expect(errorsOf(patchFor(report, { operations: [{ op: "update-metric", metricId: "m", value: 1 }] }))[0]).toMatch(/^schema:/);
    expect(errorsOf(patchFor(report, { operations: [upd("e-beacon", { importance: 1 })] }))[0]).toMatch(/^schema:/);
    expect(errorsOf({ nope: true })[0]).toMatch(/^schema:/);
  });

  it("rejects a patch for another report", () => {
    expect(errorsOf(patchFor(report, { reportId: "other" })).join()).toMatch(/reportId mismatch/);
  });

  it("rejects stale versions unless rebasing is allowed (never ahead)", () => {
    const stale = patchFor(report, { basedOnVersion: 1 });
    expect(errorsOf(stale).join()).toMatch(/stale patch/);
    const r = validatePatch(report, stale, { allowRebase: true });
    expect(r.ok && r.warnings.join()).toMatch(/rebased/);
    expect(errorsOf(patchFor(report, { basedOnVersion: 9 }), { allowRebase: true }).join()).toMatch(/ahead/);
  });

  it("rejects a patch that was already applied", () => {
    const applied = makeReport({ appliedPatchIds: ["patch-1"] });
    const r = validatePatch(applied, patchFor(applied));
    expect(!r.ok && r.errors.join()).toMatch(/already been applied/);
  });

  it("rejects unknown event and project ids", () => {
    expect(errorsOf(patchFor(report, { operations: [upd("nope")] })).join()).toMatch(/unknown event nope/);
    expect(errorsOf(patchFor(report, { operations: [{ op: "reject-event", eventId: "nope", reason: "x" }] })).join()).toMatch(/unknown event nope/);
    expect(errorsOf(patchFor(report, { operations: [{ op: "rename-project", projectId: "p-x", name: "New", rationale: "r" }] })).join()).toMatch(/unknown project p-x/);
    expect(errorsOf(patchFor(report, { operations: [{ op: "set-narrative", section: "project-story", refId: "p-x", text: "t" }] })).join()).toMatch(/unknown project p-x/);
    expect(errorsOf(patchFor(report, { operations: [{ op: "set-narrative", section: "project-story", text: "t" }] })).join()).toMatch(/requires refId/);
    expect(errorsOf(patchFor(report, { operations: [upd("e-beacon", { projectId: "p-x" })] })).join()).toMatch(/unknown project p-x/);
    expect(errorsOf(patchFor(report, { operations: [addEvent("e-new", { projectId: "p-x" })] })).join()).toMatch(/unknown project p-x/);
  });

  it("rejects evidence ids that exist neither in the report nor in the patch", () => {
    expect(errorsOf(patchFor(report, { operations: [upd("e-beacon", {}, ["ev-ghost"])] })).join()).toMatch(/unknown evidence id ev-ghost/);
    expect(errorsOf(patchFor(report, { operations: [{ op: "reject-event", eventId: "e-kudos", reason: "x", contradictingEvidenceIds: ["ev-ghost"] }] })).join()).toMatch(/ev-ghost/);
    expect(errorsOf(patchFor(report, { operations: [addEvent("e-new", { evidenceIds: ["ev-ghost"] })] })).join()).toMatch(/ev-ghost/);
    expect(validatePatch(report, patchFor(report, { evidence: [newEvidence("ev-new")], operations: [upd("e-beacon", {}, ["ev-new"])] })).ok).toBe(true);
  });

  it("requires unique patch evidence ids that do not collide with different existing evidence", () => {
    expect(errorsOf(patchFor(report, { evidence: [newEvidence("ev-a"), newEvidence("ev-a")] })).join()).toMatch(/duplicate evidence id/);
    expect(errorsOf(patchFor(report, { evidence: [newEvidence("ev-mail-1")] })).join()).toMatch(/collides/);
    expect(validatePatch(report, patchFor(report, { evidence: [EVIDENCE[0]] })).ok).toBe(true); // identical re-send is fine
  });

  it("requires add-event provider to match the patch provider and ids to be new", () => {
    expect(errorsOf(patchFor(report, { operations: [addEvent("e-new", { provider: "cowork" })] })).join()).toMatch(/must equal patch provider/);
    expect(errorsOf(patchFor(report, { operations: [addEvent("e-atlas")] })).join()).toMatch(/already exists/);
  });

  it("limits premium providers to 8 event operations and 4 topics", () => {
    const nine = Array.from({ length: 9 }, () => upd("e-beacon"));
    expect(errorsOf(patchFor(report, { provider: "cowork", operations: nine })).join()).toMatch(/at most 8 events/);
    expect(errorsOf(patchFor(report, { provider: "copilot-harness", topics: ["a", "b", "c", "d", "e"] })).join()).toMatch(/at most 4 topics/);
    expect(validatePatch(report, patchFor(report, { provider: "copilot-chat-api", operations: nine })).ok).toBe(true);
  });

  it("requires supporting evidence to confirm or verify", () => {
    expect(errorsOf(patchFor(report, { operations: [upd("e-beacon", { confidence: "confirmed" })] })).join()).toMatch(/requires at least one supporting evidence/);
    expect(errorsOf(patchFor(report, { operations: [upd("e-beacon", { verification: "verified" })] })).join()).toMatch(/requires at least one supporting evidence/);
    expect(validatePatch(report, patchFor(report, { operations: [upd("e-beacon", { verification: "verified", confidence: "confirmed" }, ["ev-mail-2"])] })).ok).toBe(true);
  });

  it("rejects contradictory operations on the same event", () => {
    expect(errorsOf(patchFor(report, { operations: [upd("e-kudos"), { op: "reject-event", eventId: "e-kudos", reason: "dup" }] })).join()).toMatch(/both updated and rejected/);
  });

  it("strips URLs that are not evidence links, keeping evidence links", () => {
    const r = validatePatch(
      report,
      patchFor(report, {
        notes: "See https://evil.example.com/phish now",
        operations: [upd("e-beacon", { description: "Approved, see https://contoso.sharepoint.com/sites/Beacon/Shared%20Documents/Beacon%20business%20case.docx and http://tracker.example.net/x." }, ["ev-file-1"])],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.patch.notes).toBe(`See ${STRIPPED_LINK} now`);
    const op = r.patch.operations[0];
    expect(op?.op === "update-event" && op.changes.description).toBe(`Approved, see https://contoso.sharepoint.com/sites/Beacon/Shared%20Documents/Beacon%20business%20case.docx and ${STRIPPED_LINK}.`);
    expect(r.warnings).toHaveLength(2);
  });
});
