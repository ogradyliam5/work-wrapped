import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { createIdentityResolver } from "../identity";
import { createHttpApp, createMcpServer } from "../server";
import { MemoryLedgerStore } from "../store";
import { createWrappedTools, PLAYER_META_KEY, PLAYER_RESOURCE_URI, type PlayerPayload } from "../tools";
import { buildMinimalReport } from "../minimal-report";
import { testConfig } from "./helpers";

const EXPECTED_TOOLS = [
  "apply_story_patch",
  "cancel_generation",
  "delete_my_data",
  "edit_projects",
  "exclude_person",
  "generate_wrapped",
  "get_achievement_evidence",
  "get_coverage_summary",
  "get_generation_status",
  "get_project_details",
  "get_wrapped_report",
  "get_wrapped_scene",
  "get_wrapped_status",
  "open_wrapped",
  "request_report_export",
  "save_user_review",
  "start_generation",
  "update_report_preferences",
];

describe("MCP protocol (in-memory transport)", () => {
  const config = testConfig();
  const store = new MemoryLedgerStore();
  let client: Client;

  beforeAll(async () => {
    await store.forUser({ userId: config.devUser.id, source: "dev" }).saveReport(buildMinimalReport({ reportId: "rep_dev" }));
    const server = createMcpServer({
      tools: createWrappedTools({ config, store, planner: null }),
      resolveIdentity: createIdentityResolver(config),
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "test-host", version: "1.0.0" });
    await client.connect(clientTransport);
  });
  afterAll(async () => client?.close());

  it("lists all tools with descriptions, schemas and annotations", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(EXPECTED_TOOLS);
    for (const t of tools) {
      expect(t.description!.length, t.name).toBeLessThan(1024);
      expect(t.inputSchema.type, t.name).toBe("object");
      expect(t.outputSchema?.type, t.name).toBe("object");
      expect(typeof t.annotations?.readOnlyHint, t.name).toBe("boolean");
    }
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
    expect(readOnly).toEqual(expect.arrayContaining(["get_wrapped_status", "get_wrapped_report", "open_wrapped", "get_coverage_summary"]));
    expect(tools.find((t) => t.name === "delete_my_data")?.annotations?.destructiveHint).toBe(true);
  });

  it("open_wrapped declares the MCP App UI resource", async () => {
    const { tools } = await client.listTools();
    const open = tools.find((t) => t.name === "open_wrapped")!;
    expect((open._meta as { ui?: { resourceUri?: string } }).ui?.resourceUri).toBe("ui://workwrapped/player.html");
    expect(open._meta?.["ui/resourceUri"]).toBe(PLAYER_RESOURCE_URI);
    const start = tools.find((t) => t.name === "start_generation")!;
    expect((start._meta as { ui?: { resourceUri?: string } }).ui?.resourceUri).toBe("ui://workwrapped/player.html");
    const plain = tools.find((t) => t.name === "get_wrapped_report")!;
    expect(plain._meta?.ui).toBeUndefined();
  });

  it("lists and reads the player resource with the MCP Apps MIME type", async () => {
    const { resources } = await client.listResources();
    const player = resources.find((r) => r.uri === PLAYER_RESOURCE_URI);
    expect(player?.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(RESOURCE_MIME_TYPE).toBe("text/html;profile=mcp-app");
    const read = await client.readResource({ uri: PLAYER_RESOURCE_URI });
    const content = read.contents[0] as { mimeType?: string; text?: string; _meta?: { ui?: { csp?: unknown } } };
    expect(content.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(content.text).toMatch(/^<!DOCTYPE html>/i);
    expect(content._meta?.ui?.csp).toEqual({ connectDomains: [], resourceDomains: [] });
  });

  it("open_wrapped result carries fallback text, structuredContent and the player payload", async () => {
    const result = await client.callTool({ name: "open_wrapped", arguments: {} });
    const text = (result.content as { type: string; text: string }[])[0]!.text;
    expect(text).toContain("#/report/rep_dev");
    expect((result.structuredContent as { reportId: string }).reportId).toBe("rep_dev");
    const payload = (result._meta as Record<string, unknown>)[PLAYER_META_KEY] as PlayerPayload;
    expect(payload.slides.length).toBeGreaterThan(5);
    expect(JSON.stringify(result)).not.toMatch(/token|secret/i);
  });

  it("every tool returns text content (fallback for hosts without MCP Apps)", async () => {
    const args: Record<string, Record<string, unknown>> = {
      get_achievement_evidence: { eventId: "evt_atlas_live" },
      save_user_review: { eventId: "evt_cert", action: "accept" },
      delete_my_data: { confirm: false },
      cancel_generation: {},
      edit_projects: { action: "hide", projectId: "prj_cloud" },
      exclude_person: { person: "Jo Okafor" },
      apply_story_patch: { operations: [{ op: "set-narrative", section: "year-summary", text: "A steady year." }] },
      get_wrapped_scene: { scene: "summary" },
    };
    for (const name of EXPECTED_TOOLS) {
      const r = await client.callTool({ name, arguments: args[name] ?? {} });
      const first = (r.content as { type: string; text?: string }[])[0];
      expect(first?.type, name).toBe("text");
      expect(first?.text?.length, name).toBeGreaterThan(10);
      expect(r.structuredContent, name).toBeTypeOf("object");
    }
  });
});

describe("MCP over Streamable HTTP (dev mode)", () => {
  it("serves health, tools and resources over /mcp", async () => {
    const config = testConfig();
    const app = createHttpApp({ config, service: { store: new MemoryLedgerStore(), planner: null } });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const health = await (await fetch(`${base}/healthz`)).json();
      expect(health).toMatchObject({ status: "ok", auth: "dev", store: "memory" });

      const client = new Client({ name: "http-test", version: "1.0.0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
      const { tools } = await client.listTools();
      expect(tools.length).toBe(EXPECTED_TOOLS.length);
      const { resources } = await client.listResources();
      expect(resources[0]?.mimeType).toBe(RESOURCE_MIME_TYPE);
      const gen = await client.callTool({ name: "generate_wrapped", arguments: { source: "demo", year: 2026 } });
      expect((gen.structuredContent as { generated: boolean }).generated).toBe(true);
      const open = await client.callTool({ name: "open_wrapped", arguments: {} });
      expect((open._meta as Record<string, PlayerPayload>)[PLAYER_META_KEY]?.slides.length).toBeGreaterThan(0);

      // A server build (sample year in dev), followed with progress notifications while waiting.
      const started = await client.callTool({ name: "start_generation", arguments: { period: { year: 2025 } } });
      expect((started.structuredContent as { started: boolean }).started).toBe(true);
      const progress: number[] = [];
      let done = false;
      for (let i = 0; i < 20 && !done; i++) {
        const status = await client.callTool({ name: "get_generation_status", arguments: { waitSeconds: 2 } }, undefined, { onprogress: (p) => void progress.push(p.progress) });
        done = (status.structuredContent as { job: { stage: string } }).job.stage === "complete";
      }
      expect(done).toBe(true);
      expect(progress.length).toBeGreaterThan(0);
      await client.close();

      const get = await fetch(`${base}/mcp`);
      expect(get.status).toBe(405);

      // DNS-rebinding protection: foreign Host headers are refused on /mcp (health stays reachable for probes).
      const port = (server.address() as AddressInfo).port;
      const statusFor = (path: string, host: string) =>
        new Promise<number>((resolve, reject) => {
          const req = request({ host: "127.0.0.1", port, path, method: path === "/mcp" ? "POST" : "GET", headers: { host, "content-type": "application/json" } }, (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          });
          req.on("error", reject);
          req.end(path === "/mcp" ? JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) : undefined);
        });
      expect(await statusFor("/mcp", "evil.example")).toBe(403);
      expect(await statusFor("/healthz", "10.0.0.7:3978")).toBe(200);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
