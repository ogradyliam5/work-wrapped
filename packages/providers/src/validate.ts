import { type Evidence, IntelligencePatch, type PatchOperation, type WrappedReport } from "@workwrapped/schema";
import { PREMIUM_MAX_EVENT_OPS, PREMIUM_MAX_TOPICS, PREMIUM_PROVIDERS } from "./types";

export type ValidationResult = { ok: true; patch: IntelligencePatch; warnings: string[] } | { ok: false; errors: string[] };

export interface ValidateOptions {
  /** Accept a patch computed against an OLDER report version (ids are still checked against the current one). */
  allowRebase?: boolean;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'()\]]+/gi;
export const STRIPPED_LINK = "[link removed]";

function sameEvidence(a: Evidence, b: Evidence): boolean {
  return a.sourceType === b.sourceType && a.sourceId === b.sourceId && a.occurredAt === b.occurredAt && (a.link ?? "") === (b.link ?? "") && (a.title ?? "") === (b.title ?? "") && (a.excerpt ?? "") === (b.excerpt ?? "");
}

function normaliseUrl(u: string): string {
  return u.replace(/[.,;:!?]+$/, "").replace(/\/+$/, "").toLowerCase();
}

/**
 * Validate an untrusted provider patch against the schema AND the current report.
 * Returns a sanitised patch (unknown URLs stripped from free text) plus warnings, or the list of errors.
 */
export function validatePatch(report: WrappedReport, patch: unknown, opts: ValidateOptions = {}): ValidationResult {
  const parsed = IntelligencePatch.safeParse(patch);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `schema: ${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`) };
  }
  const p = structuredClone(parsed.data);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (p.reportId !== report.reportId) errors.push(`reportId mismatch: patch targets "${p.reportId}", report is "${report.reportId}"`);
  if (p.basedOnVersion !== report.version) {
    if (!opts.allowRebase) errors.push(`stale patch: basedOnVersion ${p.basedOnVersion} but report is at version ${report.version}`);
    else if (p.basedOnVersion > report.version) errors.push(`basedOnVersion ${p.basedOnVersion} is ahead of report version ${report.version}`);
    else warnings.push(`rebased from version ${p.basedOnVersion} onto ${report.version}`);
  }
  if (report.appliedPatchIds.includes(p.patchId)) errors.push(`patch ${p.patchId} has already been applied`);

  // --- evidence ---
  const existingEvidence = new Map(report.evidence.map((e) => [e.id, e]));
  const patchEvidenceIds = new Set<string>();
  for (const ev of p.evidence) {
    if (patchEvidenceIds.has(ev.id)) errors.push(`duplicate evidence id in patch: ${ev.id}`);
    patchEvidenceIds.add(ev.id);
    const prior = existingEvidence.get(ev.id);
    if (prior && !sameEvidence(prior, ev)) errors.push(`evidence id ${ev.id} collides with different existing evidence`);
  }
  const knownEvidence = (id: string) => existingEvidence.has(id) || patchEvidenceIds.has(id);
  const requireEvidence = (ids: readonly string[], where: string) => {
    for (const id of ids) if (!knownEvidence(id)) errors.push(`${where}: unknown evidence id ${id}`);
  };

  // --- ids and authority ---
  const events = new Map(report.events.map((e) => [e.id, e]));
  const projects = new Set(report.projects.map((pr) => pr.id));
  const premium = PREMIUM_PROVIDERS.has(p.provider);
  let eventOps = 0;
  const updated = new Set<string>();
  const rejected = new Set<string>();
  const added = new Set<string>();

  p.operations.forEach((op, i) => {
    const where = `operations[${i}] ${op.op}`;
    switch (op.op) {
      case "update-event": {
        eventOps++;
        if (!events.has(op.eventId)) errors.push(`${where}: unknown event ${op.eventId}`);
        updated.add(op.eventId);
        requireEvidence(op.addEvidenceIds, where);
        if (op.changes.projectId && !projects.has(op.changes.projectId)) errors.push(`${where}: unknown project ${op.changes.projectId}`);
        if ((op.changes.confidence === "confirmed" || op.changes.verification === "verified") && op.addEvidenceIds.length === 0)
          errors.push(`${where}: setting confidence "confirmed" or verification "verified" requires at least one supporting evidence id`);
        break;
      }
      case "add-event": {
        eventOps++;
        const ev = op.event;
        if (events.has(ev.id) || added.has(ev.id)) errors.push(`${where}: event id ${ev.id} already exists`);
        added.add(ev.id);
        if (ev.provider !== p.provider) errors.push(`${where}: event.provider "${ev.provider}" must equal patch provider "${p.provider}"`);
        if (ev.projectId && !projects.has(ev.projectId)) errors.push(`${where}: unknown project ${ev.projectId}`);
        requireEvidence(ev.evidenceIds, where);
        if (ev.confidence === "confirmed" || ev.verification === "verified") {
          if (ev.evidenceIds.length === 0) errors.push(`${where}: "confirmed"/"verified" requires supporting evidence`);
        }
        break;
      }
      case "reject-event":
        if (!events.has(op.eventId)) errors.push(`${where}: unknown event ${op.eventId}`);
        rejected.add(op.eventId);
        requireEvidence(op.contradictingEvidenceIds, where);
        break;
      case "rename-project":
        if (!projects.has(op.projectId)) errors.push(`${where}: unknown project ${op.projectId}`);
        break;
      case "set-narrative":
        if (op.section === "project-story") {
          if (!op.refId) errors.push(`${where}: project-story requires refId`);
          else if (!projects.has(op.refId)) errors.push(`${where}: unknown project ${op.refId}`);
        }
        break;
      case "set-archetype":
        break;
    }
  });
  for (const id of updated) if (rejected.has(id)) errors.push(`event ${id} is both updated and rejected in one patch`);

  if (premium) {
    if (eventOps > PREMIUM_MAX_EVENT_OPS) errors.push(`premium provider ${p.provider} may change at most ${PREMIUM_MAX_EVENT_OPS} events per patch (got ${eventOps})`);
    if (p.topics.length > PREMIUM_MAX_TOPICS) errors.push(`premium provider ${p.provider} may research at most ${PREMIUM_MAX_TOPICS} topics (got ${p.topics.length})`);
  }

  if (errors.length) return { ok: false, errors };

  // --- URL hygiene: only links already present in evidence may appear in text ---
  const allowed = new Set([...report.evidence, ...p.evidence].map((e) => e.link).filter((l): l is string => !!l).map(normaliseUrl));
  const scrub = (text: string, where: string): string =>
    text.replace(URL_RE, (raw) => {
      const url = raw.replace(/[.,;:!?]+$/, "");
      const tail = raw.slice(url.length);
      if (allowed.has(normaliseUrl(url))) return raw;
      warnings.push(`${where}: stripped URL not present in evidence links (${url.slice(0, 80)})`);
      return `${STRIPPED_LINK}${tail}`;
    });
  p.notes = scrub(p.notes, "notes");
  p.topics = p.topics.map((t, i) => scrub(t, `topics[${i}]`));
  p.operations = p.operations.map((op, i) => scrubOp(op, (t, f) => scrub(t, `operations[${i}].${f}`)));
  return { ok: true, patch: p, warnings };
}

function scrubOp(op: PatchOperation, s: (text: string, field: string) => string): PatchOperation {
  switch (op.op) {
    case "update-event": {
      const c = { ...op.changes };
      for (const k of ["title", "description", "personalContribution", "documentedOutcome", "businessImpact"] as const) if (c[k] !== undefined) c[k] = s(c[k] as string, `changes.${k}`);
      if (c.uncertainties) c.uncertainties = c.uncertainties.map((u, j) => s(u, `changes.uncertainties[${j}]`));
      if (c.quantities) c.quantities = c.quantities.map((q, j) => ({ ...q, text: s(q.text, `changes.quantities[${j}]`) }));
      return { ...op, changes: c, rationale: s(op.rationale, "rationale") };
    }
    case "add-event": {
      const e = { ...op.event };
      e.title = s(e.title, "event.title");
      e.description = s(e.description, "event.description");
      for (const k of ["personalContribution", "documentedOutcome", "businessImpact"] as const) if (e[k] !== undefined) e[k] = s(e[k] as string, `event.${k}`);
      e.uncertainties = e.uncertainties.map((u, j) => s(u, `event.uncertainties[${j}]`));
      e.quantities = e.quantities.map((q, j) => ({ ...q, text: s(q.text, `event.quantities[${j}]`) }));
      return { ...op, event: e, rationale: s(op.rationale, "rationale") };
    }
    case "reject-event":
      return { ...op, reason: s(op.reason, "reason") };
    case "rename-project":
      return { ...op, name: s(op.name, "name"), ...(op.summary !== undefined ? { summary: s(op.summary, "summary") } : {}), rationale: s(op.rationale, "rationale") };
    case "set-narrative":
      return { ...op, text: s(op.text, "text") };
    case "set-archetype":
      return { ...op, archetype: { ...op.archetype, description: s(op.archetype.description, "archetype.description"), basis: op.archetype.basis.map((b, j) => s(b, `archetype.basis[${j}]`)) } };
  }
}
