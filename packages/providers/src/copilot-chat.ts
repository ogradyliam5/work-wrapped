import { type CostRecord, type EventCandidate, type IntelligencePatch, PatchOperation, stableId, type WrappedReport } from "@workwrapped/schema";
import { z } from "zod";
import { byImportance, cap, evidenceFor, isGroundedQuantity, liveEvents, newPatch, projectName } from "./common";
import { extractJson, JsonClient } from "./http";
import type { CostEstimate, EnrichContext, FetchLike, IntelligenceProvider, TokenProvider } from "./types";
import { validatePatch } from "./validate";

/**
 * Microsoft 365 Copilot Chat API endpoints (verified on Learn, Dec 2026):
 *  - "graph-beta": POST https://graph.microsoft.com/beta/copilot/conversations, then
 *    POST .../copilot/conversations/{id}/chat. Preview (/beta). Requires a Microsoft 365 Copilot add-on
 *    licence (no extra cost) and ALL of the delegated permissions below.
 *  - "work-iq": POST https://workiq.svc.cloud.microsoft/rest/conversations, then .../{id}/chat.
 *    Delegated WorkIQAgent.Ask (admin consent); usage-based billing in Copilot Credits.
 */
export const COPILOT_CHAT_GRAPH_SCOPES = ["Sites.Read.All", "Mail.Read", "People.Read.All", "OnlineMeetingTranscript.Read.All", "Chat.Read", "ChannelMessage.Read.All", "ExternalItem.Read.All"];
export const WORK_IQ_SCOPES = ["api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask"];

const ENDPOINTS = {
  "graph-beta": { base: "https://graph.microsoft.com/beta/copilot/conversations", origin: "https://graph.microsoft.com", scopes: COPILOT_CHAT_GRAPH_SCOPES },
  "work-iq": { base: "https://workiq.svc.cloud.microsoft/rest/conversations", origin: "https://workiq.svc.cloud.microsoft", scopes: WORK_IQ_SCOPES },
} as const;

export interface CopilotChatApiOptions {
  tokenProvider: TokenProvider;
  fetchImpl?: FetchLike;
  endpoint?: keyof typeof ENDPOINTS;
  /** Batch events per calendar month (default) or per project. */
  groupBy?: "month" | "project";
  /** Events per chat turn (default 6). */
  batchSize?: number;
  /** Events reviewed in total (default 36): never the raw year. */
  maxEvents?: number;
  /** GBP per request for cost estimates (default 0: licence-included on graph-beta). */
  estimatedGbpPerRequest?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Fields a chat-generated update may touch. Dates, types, projects, scores and verification stay deterministic. */
const ALLOWED_CHANGES = new Set(["title", "description", "contribution", "personalContribution", "documentedOutcome", "businessImpact", "quantities", "confidence", "uncertainties"]);

const ReplyShape = z.object({ operations: z.array(z.unknown()) });

const INSTRUCTIONS = `You are helping an employee review candidate highlights of THEIR OWN working year for a private "WorkWrapped" summary.
Use ONLY the candidate events and evidence given in the additional context. Do not use web results. Do not invent facts, numbers, names or links.
For each candidate you can improve, return one operation:
- {"op":"update-event","eventId":"<id>","changes":{...},"addEvidenceIds":["<evidence id of that event>"],"rationale":"<= 600 chars"}
  "changes" may only contain: title, description, contribution (led|contributed|participated|mentioned|unknown), personalContribution, documentedOutcome, businessImpact, quantities [{"value":n,"unit":"...","text":"exact phrase from evidence"}], confidence (likely|possible|unverified|contradicted), uncertainties [strings].
- {"op":"reject-event","eventId":"<id>","reason":"...","contradictingEvidenceIds":["<evidence id>"]}
Every operation MUST cite at least one evidence id from that event's evidence list. Never use confidence "confirmed". Never include URLs.
Reply with ONLY a JSON object of the form {"operations":[...]} and no other text.`;

const RETRY_PROMPT = `Your previous reply was not valid JSON for the required contract. Reply again with ONLY {"operations":[...]} using the same rules, and no other text.`;

interface ChatReply {
  id?: string;
  messages?: Array<{ text?: string }>;
}

/** Included-tier provider: asks Microsoft 365 Copilot to refine small batches of existing candidate events. */
export class CopilotChatApiProvider implements IntelligenceProvider {
  readonly id = "copilot-chat-api" as const;
  readonly tier = "included" as const;
  private readonly endpoint: (typeof ENDPOINTS)[keyof typeof ENDPOINTS];

  constructor(private readonly opts: CopilotChatApiOptions) {
    this.endpoint = ENDPOINTS[opts.endpoint ?? "graph-beta"];
  }

  /** Small batches of existing candidates grouped by month or project. */
  batches(report: WrappedReport): EventCandidate[][] {
    const size = Math.max(1, this.opts.batchSize ?? 6);
    const chosen = liveEvents(report)
      .sort(byImportance)
      .slice(0, this.opts.maxEvents ?? 36);
    const groups = new Map<string, EventCandidate[]>();
    for (const e of chosen) {
      const key = this.opts.groupBy === "project" ? (e.projectId ?? "_none") : e.month;
      groups.set(key, [...(groups.get(key) ?? []), e]);
    }
    const out: EventCandidate[][] = [];
    for (const key of [...groups.keys()].sort()) {
      const g = groups.get(key) as EventCandidate[];
      for (let i = 0; i < g.length; i += size) out.push(g.slice(i, i + size));
    }
    return out;
  }

  estimateCost(report: WrappedReport): CostEstimate {
    const n = this.batches(report).length;
    const requests = n ? 1 + n : 0;
    const per = this.opts.estimatedGbpPerRequest ?? 0;
    const notes =
      this.opts.endpoint === "work-iq"
        ? `Work IQ Chat API: ~${requests} requests, billed in Copilot Credits (usage-based); set estimatedGbpPerRequest for a GBP estimate.`
        : `Microsoft 365 Copilot Chat API (Graph beta, preview): ~${requests} requests, included with a Microsoft 365 Copilot licence.`;
    return { gbp: Math.round(requests * per * 100) / 100, notes };
  }

  async enrich(report: WrappedReport, ctx: EnrichContext): Promise<IntelligencePatch> {
    const now = ctx.now?.() ?? new Date();
    const http = new JsonClient({
      tokenProvider: this.opts.tokenProvider,
      scopes: [...this.endpoint.scopes],
      allowedOrigins: [this.endpoint.origin],
      ...(this.opts.fetchImpl ? { fetchImpl: this.opts.fetchImpl } : {}),
      ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}),
    });
    const notes: string[] = [];
    const operations: PatchOperation[] = [];
    const batches = this.batches(report);
    const per = this.opts.estimatedGbpPerRequest ?? 0;
    const timeZone = report.user.timeZone || report.period.timeZone;

    if (batches.length) {
      const conv = await http.post<{ id?: string }>(this.endpoint.base, {}, ctx.signal);
      if (!conv?.id) throw new Error("Copilot Chat API did not return a conversation id");
      const chatUrl = `${this.endpoint.base}/${encodeURIComponent(conv.id)}/chat`;

      for (const [bi, batch] of batches.entries()) {
        if ((http.requests + 1) * per > ctx.budgetGbp + 1e-9) {
          notes.push(`Stopped before batch ${bi + 1}/${batches.length}: budget reached.`);
          break;
        }
        const context = this.contextFor(report, batch);
        const send = (text: string) =>
          http.post<ChatReply>(
            chatUrl,
            { message: { text }, additionalContext: [{ text: JSON.stringify(context) }], locationHint: { timeZone }, contextualResources: { webContext: { isWebEnabled: false } } },
            ctx.signal,
          );
        let parsed = this.parseReply(await send(INSTRUCTIONS));
        if (!parsed.ok) parsed = this.parseReply(await send(RETRY_PROMPT));
        if (!parsed.ok) {
          notes.push(`Batch ${bi + 1} dropped: malformed JSON after one retry (${parsed.error}).`);
          continue;
        }
        operations.push(...this.ground(parsed.operations, batch, report, notes, bi + 1));
      }
    }

    const cost: CostRecord = {
      id: stableId("cost", this.id, report.reportId, now.toISOString()),
      runId: report.runId,
      provider: this.id,
      unit: "requests",
      quantity: http.requests,
      estimatedGbp: Math.round(http.requests * per * 100) / 100,
      observed: false,
      notes: this.estimateCost(report).notes,
      at: now.toISOString(),
    };
    const patch = newPatch(report, this.id, now, { operations, cost, notes: cap(["Microsoft 365 Copilot Chat API review of existing candidates (web grounding off).", ...notes].join(" "), 2000) });
    return keepValidOps(report, patch, notes);
  }

  private contextFor(report: WrappedReport, batch: EventCandidate[]) {
    return {
      period: report.period.label,
      events: batch.map((e) => ({
        id: e.id,
        date: e.date.slice(0, 10),
        title: e.title,
        description: e.description,
        type: e.type,
        assertion: e.assertion,
        contribution: e.contribution,
        confidence: e.confidence,
        project: projectName(report, e.projectId),
        evidence: evidenceFor(report, e).map((ev) => ({ id: ev.id, source: ev.sourceType, title: ev.title, date: ev.occurredAt.slice(0, 10), excerpt: ev.excerpt })),
      })),
    };
  }

  private parseReply(reply: ChatReply): { ok: true; operations: unknown[] } | { ok: false; error: string } {
    const text = [...(reply?.messages ?? [])].reverse().find((m) => typeof m.text === "string")?.text ?? "";
    try {
      const shape = ReplyShape.safeParse(extractJson(text));
      return shape.success ? { ok: true, operations: shape.data.operations } : { ok: false, error: "missing operations array" };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Keep only operations grounded in the batch: known event, cited evidence from that event, evidence-backed quantities. */
  private ground(raw: unknown[], batch: EventCandidate[], report: WrappedReport, notes: string[], bi: number): PatchOperation[] {
    const out: PatchOperation[] = [];
    for (const item of raw) {
      const parsed = PatchOperation.safeParse(item);
      if (!parsed.success) {
        notes.push(`Batch ${bi}: dropped an operation that failed the patch schema.`);
        continue;
      }
      const op = parsed.data;
      if (op.op !== "update-event" && op.op !== "reject-event") {
        notes.push(`Batch ${bi}: dropped ${op.op} (not permitted for the Chat API provider).`);
        continue;
      }
      const event = batch.find((e) => e.id === op.eventId);
      if (!event) {
        notes.push(`Batch ${bi}: dropped operation for event outside the batch (${op.eventId}).`);
        continue;
      }
      const supplied = new Set(event.evidenceIds);
      const cited = op.op === "update-event" ? op.addEvidenceIds : op.contradictingEvidenceIds;
      if (!cited.length || cited.some((id) => !supplied.has(id))) {
        notes.push(`Batch ${bi}: dropped ungrounded ${op.op} for ${op.eventId} (must cite that event's supplied evidence).`);
        continue;
      }
      if (op.op === "reject-event") {
        out.push(op);
        continue;
      }
      const changes: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(op.changes)) if (ALLOWED_CHANGES.has(k)) changes[k] = v;
      if (changes.confidence === "confirmed") changes.confidence = "likely";
      const corpus = evidenceFor(report, event)
        .map((e) => `${e.title ?? ""} ${e.excerpt ?? ""}`)
        .join(" \n ");
      if (op.changes.quantities) {
        const grounded = op.changes.quantities.filter((q) => isGroundedQuantity(q, corpus));
        if (grounded.length !== op.changes.quantities.length) notes.push(`Batch ${bi}: removed quantities for ${op.eventId} that do not appear in the evidence.`);
        if (grounded.length) changes.quantities = grounded;
        else delete changes.quantities;
      }
      out.push({ ...op, changes: changes as typeof op.changes });
    }
    return out;
  }
}

/** Drop operations the validator would reject (one by one), so one bad op never sinks a whole patch. */
export function keepValidOps(report: WrappedReport, patch: IntelligencePatch, notes: string[]): IntelligencePatch {
  const whole = validatePatch(report, patch);
  if (whole.ok) return whole.patch;
  const kept = patch.operations.filter((op) => {
    const r = validatePatch(report, { ...patch, operations: [op] });
    if (!r.ok) notes.push(`Dropped invalid operation: ${r.errors[0]}`);
    return r.ok;
  });
  const next = { ...patch, operations: kept, notes: cap(`${patch.notes} ${notes.join(" ")}`.trim(), 2000) };
  const again = validatePatch(report, next);
  return again.ok ? again.patch : { ...next, operations: [] };
}
