import { type CostRecord, type Evidence, type EventCandidate, type IntelligencePatch, type PatchOperation, stableId, type WrappedReport } from "@workwrapped/schema";
import { cap, newPatch, projectName, raiseConfidence, researchCandidates, tokens } from "./common";
import { keepValidOps } from "./copilot-chat";
import { JsonClient, ProviderHttpError } from "./http";
import type { CostEstimate, EnrichContext, FetchLike, IntelligenceProvider, TokenProvider } from "./types";

/**
 * Microsoft 365 Copilot Retrieval API (verified on Learn, Dec 2026):
 * POST https://graph.microsoft.com/v1.0/copilot/retrieval
 *   { queryString (<= 1,500 chars, one sentence), dataSource: sharePoint | oneDriveBusiness | externalItem,
 *     filterExpression (KQL; invalid KQL silently runs UNSCOPED), resourceMetadata: [...], maximumNumberOfResults (1..25) }
 * Delegated Files.Read.All + Sites.Read.All for SharePoint/OneDrive. 200 requests per user per hour.
 * Licence: included with Microsoft 365 Copilot; otherwise pay-as-you-go (preview; no OneDrive).
 */
export const COPILOT_RETRIEVAL_SCOPES = ["Files.Read.All", "Sites.Read.All"];

type DataSource = "oneDriveBusiness" | "sharePoint";

export interface CopilotRetrievalApiOptions {
  tokenProvider: TokenProvider;
  fetchImpl?: FetchLike;
  useBeta?: boolean;
  dataSources?: DataSource[];
  /** Research candidates investigated (default 6). */
  maxCandidates?: number;
  /** maximumNumberOfResults per query (1..25, default 5). */
  maxResultsPerQuery?: number;
  /** Minimum relevanceScore (0..1) for a hit to count (default 0.35). */
  minRelevance?: number;
  /** Search window either side of the event date (days, default 30), clipped to the period. */
  windowDays?: number;
  /** Store a <= 280 char extract in Evidence.excerpt (default true). */
  includeExcerpts?: boolean;
  estimatedGbpPerRequest?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

interface RetrievalHit {
  webUrl?: string;
  extracts?: Array<{ text?: string; relevanceScore?: number }>;
  resourceType?: string;
  resourceMetadata?: Record<string, string | undefined>;
}

function ymd(iso: string): string {
  return iso.slice(0, 10);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function fileNameOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? url);
  } catch {
    return url;
  }
}

/** Included-tier provider: targeted evidence for research candidates, raising corroboration. */
export class CopilotRetrievalApiProvider implements IntelligenceProvider {
  readonly id = "copilot-retrieval-api" as const;
  readonly tier = "included" as const;

  constructor(private readonly opts: CopilotRetrievalApiOptions) {}

  private get sources(): DataSource[] {
    return this.opts.dataSources ?? ["oneDriveBusiness", "sharePoint"];
  }

  estimateCost(report: WrappedReport): CostEstimate {
    const requests = researchCandidates(report, this.opts.maxCandidates ?? 6).length * this.sources.length;
    const gbp = Math.round(requests * (this.opts.estimatedGbpPerRequest ?? 0) * 100) / 100;
    return { gbp, notes: `Copilot Retrieval API: ${requests} requests (limit 200/user/hour). Included with a Microsoft 365 Copilot licence; pay-as-you-go otherwise.` };
  }

  queryFor(report: WrappedReport, e: EventCandidate): { queryString: string; filterExpression: string } {
    const project = projectName(report, e.projectId);
    const queryString = cap(`${e.title}${project ? ` (${project})` : ""}`.replace(/[\r\n]+/g, " "), 1500);
    const window = this.opts.windowDays ?? 30;
    const date = ymd(e.date);
    const from = [addDays(date, -window), report.period.start].sort().at(-1) as string;
    const to = [addDays(date, window), report.period.end].sort()[0] as string;
    return { queryString, filterExpression: `LastModifiedTime>=${from} AND LastModifiedTime<=${to}` };
  }

  async enrich(report: WrappedReport, ctx: EnrichContext): Promise<IntelligencePatch> {
    const now = ctx.now?.() ?? new Date();
    const http = new JsonClient({
      tokenProvider: this.opts.tokenProvider,
      scopes: COPILOT_RETRIEVAL_SCOPES,
      allowedOrigins: ["https://graph.microsoft.com"],
      ...(this.opts.fetchImpl ? { fetchImpl: this.opts.fetchImpl } : {}),
      ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}),
    });
    const url = `https://graph.microsoft.com/${this.opts.useBeta ? "beta" : "v1.0"}/copilot/retrieval`;
    const per = this.opts.estimatedGbpPerRequest ?? 0;
    const minRelevance = this.opts.minRelevance ?? 0.35;
    const notes: string[] = [];
    const evidence = new Map<string, Evidence>();
    const operations: PatchOperation[] = [];
    const existingByLink = new Map(report.evidence.filter((e) => e.link).map((e) => [e.link as string, e]));
    const existingIds = new Set(report.evidence.map((e) => e.id));

    for (const event of researchCandidates(report, this.opts.maxCandidates ?? 6)) {
      const { queryString, filterExpression } = this.queryFor(report, event);
      const terms = tokens(`${event.title} ${projectName(report, event.projectId) ?? ""}`);
      const cited = new Set<string>();
      for (const dataSource of this.sources) {
        if ((http.requests + 1) * per > ctx.budgetGbp + 1e-9) {
          notes.push("Stopped early: budget reached.");
          break;
        }
        let hits: RetrievalHit[] = [];
        try {
          const res = await http.post<{ retrievalHits?: RetrievalHit[] }>(url, { queryString, dataSource, filterExpression, resourceMetadata: ["title", "author"], maximumNumberOfResults: Math.min(25, Math.max(1, this.opts.maxResultsPerQuery ?? 5)) }, ctx.signal);
          hits = res?.retrievalHits ?? [];
        } catch (e) {
          if (e instanceof ProviderHttpError && (e.status === 401 || e.status === 403) && http.requests <= 1) throw e;
          if (!(e instanceof ProviderHttpError)) throw e;
          notes.push(`${dataSource} query for ${event.id} failed (HTTP ${e.status}).`);
          continue;
        }
        for (const hit of hits) {
          const extract = hit.extracts?.[0];
          const text = extract?.text ?? "";
          const title = hit.resourceMetadata?.title ?? (hit.webUrl ? fileNameOf(hit.webUrl) : "");
          if (!hit.webUrl) continue;
          if (typeof extract?.relevanceScore !== "number" || extract.relevanceScore < minRelevance) continue;
          const hay = `${title} ${text}`.toLowerCase();
          if (!terms.some((t) => hay.includes(t))) continue; // not grounded in the candidate's own terms
          const prior = existingByLink.get(hit.webUrl);
          if (prior) {
            cited.add(prior.id);
            continue;
          }
          let id = stableId("ev_ret", hit.webUrl);
          while (existingIds.has(id) && !evidence.has(id)) id = stableId("ev_ret", hit.webUrl, id);
          if (!evidence.has(id)) {
            const author = hit.resourceMetadata?.author;
            const ev: Evidence = {
              id,
              sourceType: "files",
              sourceId: hit.webUrl,
              title: cap(title || "Document", 200),
              authorRelationship: author && author === report.user.displayName ? "authored" : "other",
              occurredAt: event.date,
              link: hit.webUrl,
              accessStatus: "accessible",
              lastVerifiedAt: now.toISOString(),
              provider: this.id,
            };
            if ((this.opts.includeExcerpts ?? true) && text) ev.excerpt = cap(text.replace(/\s+/g, " ").trim(), 280);
            evidence.set(id, ev);
          }
          cited.add(id);
        }
      }
      if (!cited.size) continue;
      const changes: Extract<PatchOperation, { op: "update-event" }>["changes"] = {};
      const confidence = raiseConfidence(event.confidence);
      if (confidence !== event.confidence) changes.confidence = confidence;
      if (event.verification === "unverified") changes.verification = "corroborated";
      operations.push({
        op: "update-event",
        eventId: event.id,
        changes,
        addEvidenceIds: [...cited],
        rationale: cap(`Copilot Retrieval API found ${cited.size} matching document(s) in ${this.sources.join(" and ")} near ${ymd(event.date)} (relevance >= ${minRelevance}).`, 600),
      });
    }

    const used = new Set(operations.flatMap((o) => (o.op === "update-event" ? o.addEvidenceIds : [])));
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
    const patch = newPatch(report, this.id, now, {
      operations,
      evidence: [...evidence.values()].filter((e) => used.has(e.id)).slice(0, 80),
      cost,
      notes: cap(["Targeted evidence from the Microsoft 365 Copilot Retrieval API (security-trimmed to the user).", ...notes].join(" "), 2000),
    });
    return keepValidOps(report, patch, notes);
  }
}
