import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { loadConfig, type ServerConfig } from "../config";
import type { Identity } from "../identity";
import { buildMinimalReport } from "../minimal-report";
import { MemoryLedgerStore, type LedgerStore } from "../store";
import { createWrappedTools, runTool, type ServiceDeps, type ToolDefinition } from "../tools";

export const ALICE: Identity = { userId: "11111111-1111-1111-1111-111111111111", tenantId: "t1", displayName: "Alice", source: "entra" };
export const BOB: Identity = { userId: "22222222-2222-2222-2222-222222222222", tenantId: "t1", displayName: "Bob", source: "entra" };

export const TEST_SECRET = "test-link-secret-0123456789abcdef-0123456789";

export function testConfig(env: Record<string, string> = {}): ServerConfig {
  return loadConfig({ WW_AUTH: "dev", WW_STORE: "memory", WW_LINK_SECRET: TEST_SECRET, WW_WEB_ORIGIN: "https://wrapped.example", ...env });
}

export interface Harness {
  store: LedgerStore;
  config: ServerConfig;
  tools: Map<string, ToolDefinition>;
  clock: { now: Date };
  call(name: string, args: Record<string, unknown>, identity?: Identity): Promise<CallToolResult>;
}

export function harness(overrides: Partial<ServiceDeps> = {}, env: Record<string, string> = {}): Harness {
  const store = overrides.store ?? new MemoryLedgerStore();
  const config = overrides.config ?? testConfig(env);
  const clock = { now: new Date("2026-12-06T12:00:00Z") };
  const list = createWrappedTools({
    store,
    config,
    now: () => clock.now,
    planner: null,
    demoLoader: async (o) => ({ report: buildMinimalReport({ year: o.year }), source: "built-in" }),
    ...overrides,
  });
  const tools = new Map(list.map((t) => [t.name, t]));
  return {
    store,
    config,
    tools,
    clock,
    async call(name, args, identity = ALICE) {
      const tool = tools.get(name);
      if (!tool) throw new Error(`unknown tool ${name}`);
      const parsed = tool.inputSchema.parse(args);
      const result = await runTool(tool, parsed, () => identity);
      // As the MCP SDK does: a successful result must match the tool's declared output schema.
      if (!result.isError) tool.outputSchema.parse(result.structuredContent);
      return result;
    },
  };
}

export function textOf(result: CallToolResult): string {
  const first = result.content[0];
  return first && first.type === "text" ? first.text : "";
}

export function sc<T = Record<string, unknown>>(result: CallToolResult): T {
  return (result.structuredContent ?? {}) as T;
}

/** Seed a report for a user directly in the store. */
export async function seed(store: LedgerStore, identity: Identity, reportId = "rep_alice") {
  const report = buildMinimalReport({ reportId, userId: identity.userId, firstName: identity.displayName ?? "Test" });
  await store.forUser(identity).saveReport(report);
  return report;
}
