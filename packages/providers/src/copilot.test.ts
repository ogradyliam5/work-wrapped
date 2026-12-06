import { describe, expect, it } from "vitest";
import { applyPatch } from "./apply";
import { COPILOT_CHAT_GRAPH_SCOPES, CopilotChatApiProvider } from "./copilot-chat";
import { COPILOT_RETRIEVAL_SCOPES, CopilotRetrievalApiProvider } from "./copilot-retrieval";
import { makeReport } from "./testing/report";
import { validatePatch } from "./validate";

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function fakeFetch(handler: (call: Call) => { status?: number; body?: unknown; headers?: Record<string, string> }) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    const call = { url, headers: init.headers as Record<string, string>, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} };
    calls.push(call);
    const r = handler(call);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json", ...r.headers } });
  };
  return { fetchImpl, calls };
}

function tokens() {
  const requested: string[][] = [];
  return { requested, getToken: async (s: string[]) => (requested.push(s), "tok") };
}

const NOW = () => new Date("2026-12-06T12:00:00.000Z");
const reply = (text: string) => ({ id: "conv1", turnCount: 1, messages: [{ id: "m0", text: "prompt echo" }, { id: "m1", text }] });
const eventsIn = (call: Call): string[] => {
  const ctx = JSON.parse(((call.body.additionalContext as Array<{ text: string }>)[0] as { text: string }).text) as { events: Array<{ id: string }> };
  return ctx.events.map((e) => e.id);
};

describe("CopilotChatApiProvider", () => {
  it("reviews small batches, keeps grounded operations and drops ungrounded ones", async () => {
    const { fetchImpl, calls } = fakeFetch((call) => {
      if (call.url.endsWith("/copilot/conversations")) return { status: 201, body: { id: "conv1", status: "active", turnCount: 0 } };
      const ids = eventsIn(call);
      if (ids.includes("e-beacon"))
        return {
          body: reply(
            JSON.stringify({
              operations: [
                {
                  op: "update-event",
                  eventId: "e-beacon",
                  changes: {
                    documentedOutcome: "Board approved phase 2 in principle.",
                    confidence: "confirmed",
                    quantities: [
                      { value: 250, unit: "k GBP", text: "budget 250k" },
                      { value: 42, unit: "%", text: "42% faster" },
                    ],
                  },
                  addEvidenceIds: ["ev-mail-2"],
                  rationale: "The reply from the board confirms approval.",
                },
              ],
            }),
          ),
        };
      if (ids.includes("e-kudos")) return { body: reply('Here you go:\n```json\n{"operations":[{"op":"update-event","eventId":"e-kudos","changes":{"contribution":"led"},"addEvidenceIds":["ev-chat-2"],"rationale":"Thanked by name."}]}\n```') };
      if (ids.includes("e-workshop"))
        return {
          body: reply(
            JSON.stringify({
              operations: [
                { op: "update-event", eventId: "e-workshop", changes: { title: "Invented title" }, addEvidenceIds: ["ev-mail-1"], rationale: "evidence from another event" },
                { op: "update-event", eventId: "e-atlas", changes: { title: "Out of batch" }, addEvidenceIds: ["ev-mail-1"], rationale: "x" },
                { op: "update-event", eventId: "e-workshop", changes: { title: "No evidence" }, addEvidenceIds: [], rationale: "x" },
                { op: "set-narrative", section: "intro", text: "Not allowed here" },
              ],
            }),
          ),
        };
      return { body: reply('{"operations":[]}') };
    });
    const tk = tokens();
    const provider = new CopilotChatApiProvider({ tokenProvider: tk, fetchImpl });
    const report = makeReport();
    expect(provider.batches(report).map((b) => b.map((e) => e.id))).toEqual([["e-atlas"], ["e-beacon"], ["e-workshop"], ["e-kudos"]]);
    expect(provider.estimateCost(report)).toMatchObject({ gbp: 0 });

    const patch = await provider.enrich(report, { budgetGbp: 3, now: NOW });

    expect(calls[0]?.url).toBe("https://graph.microsoft.com/beta/copilot/conversations");
    expect(calls[1]?.url).toBe("https://graph.microsoft.com/beta/copilot/conversations/conv1/chat");
    expect(calls[1]?.body).toMatchObject({ locationHint: { timeZone: "Europe/Dublin" }, contextualResources: { webContext: { isWebEnabled: false } } });
    expect(calls[1]?.headers.Authorization).toBe("Bearer tok");
    expect(tk.requested[0]).toEqual(COPILOT_CHAT_GRAPH_SCOPES);
    expect(calls.some((c) => JSON.stringify(c.body).includes("e-hidden"))).toBe(false); // hidden events never leave

    expect(patch.operations.map((o) => (o.op === "update-event" ? o.eventId : o.op))).toEqual(["e-beacon", "e-kudos"]);
    const beacon = patch.operations[0];
    expect(beacon?.op === "update-event" && beacon.changes).toEqual({
      documentedOutcome: "Board approved phase 2 in principle.",
      confidence: "likely", // chat may not confirm
      quantities: [{ value: 250, unit: "k GBP", text: "budget 250k" }], // ungrounded 42% removed
    });
    expect(patch.notes).toMatch(/ungrounded/);
    expect(patch.notes).toMatch(/not permitted/);
    expect(patch.cost).toMatchObject({ provider: "copilot-chat-api", unit: "requests", quantity: 5, estimatedGbp: 0 });
    expect(validatePatch(report, patch).ok).toBe(true);
    const next = applyPatch(report, patch, { now: NOW });
    expect(next.events.find((e) => e.id === "e-beacon")).toMatchObject({ provenance: "included-ai", confidence: "likely" });
  });

  it("retries once on malformed JSON, then drops the batch with a note", async () => {
    let chats = 0;
    const ok = fakeFetch((call) => {
      if (call.url.endsWith("/conversations")) return { status: 201, body: { id: "c" } };
      chats++;
      return { body: reply(chats === 1 ? "Sure! Atlas went great." : '{"operations":[{"op":"update-event","eventId":"e-atlas","changes":{"contribution":"led"},"addEvidenceIds":["ev-mail-1"],"rationale":"Sent the go-live note."}]}') };
    });
    const p1 = await new CopilotChatApiProvider({ tokenProvider: tokens(), fetchImpl: ok.fetchImpl, maxEvents: 1 }).enrich(makeReport(), { budgetGbp: 3, now: NOW });
    expect(chats).toBe(2);
    expect(p1.operations).toHaveLength(1);
    expect(ok.calls[2]?.body.message).toMatchObject({ text: expect.stringMatching(/not valid JSON/) });

    const bad = fakeFetch((call) => (call.url.endsWith("/conversations") ? { status: 201, body: { id: "c" } } : { body: reply('{"operations": [ oops') }));
    const p2 = await new CopilotChatApiProvider({ tokenProvider: tokens(), fetchImpl: bad.fetchImpl, maxEvents: 1 }).enrich(makeReport(), { budgetGbp: 3, now: NOW });
    expect(bad.calls).toHaveLength(3); // create + 2 attempts
    expect(p2.operations).toEqual([]);
    expect(p2.notes).toMatch(/Batch 1 dropped: malformed JSON after one retry/);
  });

  it("targets the Work IQ REST endpoint with the WorkIQAgent.Ask scope when configured", async () => {
    const { fetchImpl, calls } = fakeFetch((call) => (call.url.endsWith("/conversations") ? { status: 201, body: { id: "w1" } } : { body: reply('{"operations":[]}') }));
    const tk = tokens();
    await new CopilotChatApiProvider({ tokenProvider: tk, fetchImpl, endpoint: "work-iq", maxEvents: 1 }).enrich(makeReport(), { budgetGbp: 3, now: NOW });
    expect(calls.map((c) => c.url)).toEqual(["https://workiq.svc.cloud.microsoft/rest/conversations", "https://workiq.svc.cloud.microsoft/rest/conversations/w1/chat"]);
    expect(tk.requested[0]).toEqual(["api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask"]);
  });
});

describe("CopilotRetrievalApiProvider", () => {
  const BOARD_PACK = "https://contoso-my.sharepoint.com/personal/meganb/Documents/Beacon%20board%20pack.pptx";
  const BUSINESS_CASE = "https://contoso.sharepoint.com/sites/Beacon/Shared%20Documents/Beacon%20business%20case.docx";

  it("adds grounded evidence and raises corroboration for research candidates", async () => {
    const { fetchImpl, calls } = fakeFetch((call) => {
      const q = call.body.queryString as string;
      if (!q.startsWith("Beacon")) return { body: { retrievalHits: [] } };
      if (call.body.dataSource === "oneDriveBusiness")
        return {
          body: {
            retrievalHits: [
              { webUrl: BOARD_PACK, extracts: [{ text: "Beacon phase 2 board pack: approved by the board on 19 June.", relevanceScore: 0.82 }], resourceType: "driveItem", resourceMetadata: { title: "Beacon board pack", author: "Megan Bowen" } },
              { webUrl: "https://contoso-my.sharepoint.com/personal/meganb/Documents/Canteen.docx", extracts: [{ text: "Lunch menu for June", relevanceScore: 0.9 }], resourceType: "driveItem", resourceMetadata: { title: "Canteen" } },
              { webUrl: "https://contoso-my.sharepoint.com/personal/meganb/Documents/low.docx", extracts: [{ text: "Beacon scratch notes", relevanceScore: 0.1 }], resourceType: "driveItem", resourceMetadata: { title: "low" } },
            ],
          },
        };
      return { body: { retrievalHits: [{ webUrl: BUSINESS_CASE, extracts: [{ text: "Beacon phase 2 business case", relevanceScore: 0.7 }], resourceType: "driveItem", resourceMetadata: { title: "Beacon business case" } }] } };
    });
    const tk = tokens();
    const report = makeReport();
    const provider = new CopilotRetrievalApiProvider({ tokenProvider: tk, fetchImpl, maxCandidates: 2 });
    expect(provider.estimateCost(report).notes).toMatch(/4 requests/);
    const patch = await provider.enrich(report, { budgetGbp: 3, now: NOW });

    expect(calls).toHaveLength(4);
    expect(calls[0]?.url).toBe("https://graph.microsoft.com/v1.0/copilot/retrieval");
    expect(calls[0]?.body).toEqual({
      queryString: "Beacon phase 2 approved (Beacon)",
      dataSource: "oneDriveBusiness",
      filterExpression: "LastModifiedTime>=2026-05-21 AND LastModifiedTime<=2026-07-20",
      resourceMetadata: ["title", "author"],
      maximumNumberOfResults: 5,
    });
    expect(tk.requested[0]).toEqual(COPILOT_RETRIEVAL_SCOPES);

    expect(patch.evidence).toHaveLength(1);
    expect(patch.evidence[0]).toMatchObject({ sourceType: "files", link: BOARD_PACK, title: "Beacon board pack", authorRelationship: "authored", provider: "copilot-retrieval-api", excerpt: expect.stringContaining("approved by the board") });
    expect(patch.operations).toEqual([
      { op: "update-event", eventId: "e-beacon", changes: { confidence: "likely", verification: "corroborated" }, addEvidenceIds: [patch.evidence[0]?.id, "ev-file-1"], rationale: expect.stringContaining("2 matching document") },
    ]);
    const next = applyPatch(report, patch, { now: NOW });
    expect(next.events.find((e) => e.id === "e-beacon")).toMatchObject({ verification: "corroborated", confidence: "likely", provider: "copilot-retrieval-api" });
    expect(next.evidence).toHaveLength(report.evidence.length + 1);
  });

  it("surfaces a permission failure on the first call", async () => {
    const { fetchImpl } = fakeFetch(() => ({ status: 403, body: { error: { code: "Forbidden", message: "Missing Files.Read.All" } } }));
    await expect(new CopilotRetrievalApiProvider({ tokenProvider: tokens(), fetchImpl }).enrich(makeReport(), { budgetGbp: 3, now: NOW })).rejects.toMatchObject({ status: 403 });
  });
});
