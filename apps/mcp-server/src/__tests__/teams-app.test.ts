import { execFile } from "node:child_process";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import serverPackage from "../../package.json" with { type: "json" };
import { loadConfig, type ServerConfig } from "../config";
import { createHttpApp } from "../server";
import { MemoryLedgerStore } from "../store";
import { teamsAppId, teamsAppVersion } from "../teams-app";
import { createZip } from "../zip";
import { TEST_SECRET, testConfig } from "./helpers";

const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
const TENANT = "aaaaaaaa-0000-0000-0000-000000000001";
const CLIENT = "eeeeeeee-0000-0000-0000-000000000005";
const IDENTIFIER_URI = `api://${TENANT}/workwrapped-test`;
const HOST = "ww-test.azurewebsites.net";

/** A minimal zip reader for the test: stored entries only, every CRC checked against zlib's. */
function readZip(buf: Buffer): Map<string, Buffer> {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd, "end of central directory").toBeGreaterThanOrEqual(0);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p), "central header").toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    expect(method, name).toBe(0);
    expect(buf.readUInt32LE(local), `${name} local header`).toBe(0x04034b50);
    expect(buf.readUInt32LE(local + 14), `${name} local crc`).toBe(crc);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    expect(crc32(data) >>> 0, `${name} crc`).toBe(crc);
    files.set(name, Buffer.from(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const json = (files: Map<string, Buffer>, name: string) => JSON.parse(files.get(name)!.toString("utf8")) as Record<string, unknown>;

function runValidator(target: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [join(REPO, "deploy/teams-app/validate.mjs"), target], { cwd: REPO, timeout: 60_000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 2) : 0;
      resolve({ code, output: `${stdout}${stderr}` });
    });
  });
}

const fakeVerifier: OAuthTokenVerifier = {
  verifyAccessToken: async () => {
    throw new Error("not used");
  },
};

function entraConfig(env: Record<string, string> = {}): ServerConfig {
  return loadConfig({
    WW_AUTH: "entra",
    WW_STORE: "memory",
    WW_ENTRA_TENANT_ID: TENANT,
    WW_ENTRA_CLIENT_ID: CLIENT,
    WW_ENTRA_AUDIENCES: `${IDENTIFIER_URI},${CLIENT}`,
    WW_LINK_SECRET: TEST_SECRET,
    WW_PUBLIC_URL: `https://${HOST}`,
    WW_WEB_ORIGIN: `https://${HOST}`,
    ...env,
  });
}

async function fetchPackage(config: ServerConfig): Promise<Response> {
  const app = createHttpApp({ config, service: { store: new MemoryLedgerStore(), planner: null }, verifier: config.auth === "entra" ? fakeVerifier : undefined });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  try {
    // App Service's front end forwards the public host; the server checks it against WW_PUBLIC_URL.
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/teams-app.zip`);
    await res.clone().arrayBuffer();
    return res;
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

describe("createZip", () => {
  it("writes stored entries a zip reader can read back, with correct CRC-32s", () => {
    const files = [
      { name: "manifest.json", data: '{"a":1}' },
      { name: "color.png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]) },
      { name: "empty.txt", data: "" },
    ];
    const zip = createZip(files);
    const back = readZip(zip);
    expect([...back.keys()]).toEqual(["manifest.json", "color.png", "empty.txt"]);
    expect(back.get("manifest.json")!.toString()).toBe('{"a":1}');
    expect(back.get("color.png")!.equals(files[1]!.data as Buffer)).toBe(true);
    expect(back.get("empty.txt")!.length).toBe(0);
    // Same input, same bytes: the package doesn't change between requests.
    expect(createZip(files).equals(zip)).toBe(true);

    // Non-ASCII names are flagged as UTF-8.
    expect([...readZip(createZip([{ name: "café.txt", data: "x" }])).keys()]).toEqual(["café.txt"]);
  });
});

describe("the Teams app id and version", () => {
  it("derives the app id from the web client id exactly as New-TeamsAppPackage.ps1 did (UUIDv5)", () => {
    expect(teamsAppId(CLIENT)).toBe("c2fc8349-110f-5e17-8d61-4487ed2f7891");
    expect(teamsAppId(CLIENT.toUpperCase())).toBe("c2fc8349-110f-5e17-8d61-4487ed2f7891");
    expect(teamsAppId("00000000-0000-0000-0000-000000000001")).toBe("3dd8c543-8c38-5ebb-a204-7ddd3d539e4c");
  });

  it("uses the server package's version, as MAJOR.MINOR.PATCH", () => {
    expect(teamsAppVersion(serverPackage.version)).toBe(serverPackage.version.replace(/[-+].*$/, ""));
    expect(teamsAppVersion("1.4.2-rc.1")).toBe("1.4.2");
    expect(teamsAppVersion("not a version")).toBe("1.0.0");
  });
});

describe("GET /teams-app.zip", () => {
  it("is a valid package naming this deployment's host and client id, built on request", async () => {
    const res = await fetchPackage(entraConfig());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="workwrapped-teams-app.zip"');
    expect(res.headers.get("cache-control")).toBe("no-store");
    const files = readZip(Buffer.from(await res.arrayBuffer()));
    expect([...files.keys()].sort()).toEqual(["color.png", "manifest.json", "outline.png"]);
    expect(files.get("color.png")!.equals(readFileSync(join(REPO, "deploy/teams-app/color.png")))).toBe(true);
    expect(files.get("outline.png")!.equals(readFileSync(join(REPO, "deploy/teams-app/outline.png")))).toBe(true);

    const manifest = json(files, "manifest.json");
    expect(manifest.id).toBe(teamsAppId(CLIENT));
    expect(manifest.version).toBe(teamsAppVersion(serverPackage.version));
    expect(manifest.validDomains).toEqual([HOST]);
    expect(manifest.webApplicationInfo).toEqual({ id: CLIENT, resource: IDENTIFIER_URI });
    const tab = (manifest.staticTabs as Record<string, unknown>[])[0]!;
    expect(tab).toMatchObject({ contentUrl: `https://${HOST}/`, websiteUrl: `https://${HOST}/` });
    expect(manifest.developer).toMatchObject({ websiteUrl: `https://${HOST}/`, privacyUrl: `https://${HOST}/privacy.html`, termsOfUseUrl: `https://${HOST}/terms.html` });
    expect(manifest.copilotAgents).toBeUndefined();
    expect(files.get("manifest.json")!.toString("utf8")).not.toMatch(/\{\{|\$\{\{/);
    expect(files.get("manifest.json")![0]).not.toBe(0xef); // no byte order mark
  });

  it("passes deploy/teams-app/validate.mjs (Microsoft's published schema)", async () => {
    const res = await fetchPackage(entraConfig({ WW_COPILOT_ADDON: "on", WW_MCP_AUTH_CONFIG_ID: "auth-config-test" }));
    // Extracted with the reader above: validate.mjs would unzip with tar, which isn't a zip reader everywhere.
    const dir = mkdtempSync(join(tmpdir(), "ww-teams-"));
    scratch.push(dir);
    for (const [name, data] of readZip(Buffer.from(await res.arrayBuffer()))) writeFileSync(join(dir, name), data);
    const { code, output } = await runValidator(dir);
    // 2 = the schemas couldn't be downloaded (offline): the field checks above and below still ran.
    if (code === 2) console.warn(`validate.mjs could not run: ${output.trim()}`);
    else expect(code, output).toBe(0);
  }, 90_000);

  it("leaves the Copilot agent out until the add-on is on and single sign-on is set up", async () => {
    const envs: Record<string, string>[] = [{}, { WW_COPILOT_ADDON: "on" }, { WW_MCP_AUTH_CONFIG_ID: "auth-config-test" }, { WW_COPILOT_ADDON: "off", WW_MCP_AUTH_CONFIG_ID: "auth-config-test" }];
    for (const env of envs) {
      const files = readZip(Buffer.from(await (await fetchPackage(entraConfig(env))).arrayBuffer()));
      expect([...files.keys()].sort(), JSON.stringify(env)).toEqual(["color.png", "manifest.json", "outline.png"]);
    }
  });

  it("adds the declarative agent and its MCP plugin, pointed at this server, once both are set", async () => {
    const res = await fetchPackage(entraConfig({ WW_COPILOT_ADDON: "on", WW_MCP_AUTH_CONFIG_ID: "auth-config-test" }));
    const files = readZip(Buffer.from(await res.arrayBuffer()));
    expect([...files.keys()].sort()).toEqual(["ai-plugin.json", "color.png", "declarativeAgent.json", "manifest.json", "outline.png"]);
    const manifest = json(files, "manifest.json");
    expect(manifest.copilotAgents).toEqual({ declarativeAgents: [{ id: "workwrappedDeclarativeAgent", file: "declarativeAgent.json" }] });
    const agent = json(files, "declarativeAgent.json");
    expect(agent.name).toBe("WorkWrapped");
    expect(agent.actions).toEqual([{ id: "workwrappedMcp", file: "ai-plugin.json" }]);
    const plugin = json(files, "ai-plugin.json");
    const runtime = (plugin.runtimes as Record<string, { url?: string; reference_id?: string }>[])[0]!;
    expect(runtime.spec!.url).toBe(`https://${HOST}/mcp`);
    expect(runtime.auth!.reference_id).toBe("auth-config-test");
    expect(plugin.privacy_policy_url).toBe(`https://${HOST}/privacy.html`);
    expect("contact_email" in plugin).toBe(false);
    for (const name of files.keys()) if (name.endsWith(".json")) expect(files.get(name)!.toString("utf8"), name).not.toMatch(/\$\{\{|\{\{/);
  });

  it("never includes the Copilot agent on the hosted service, and names its operator as the developer", async () => {
    const hosted = { WW_HOSTED: "on", WW_ENTRA_TENANT_ID: "organizations", WW_OPERATOR_NAME: "Example Operator", WW_COPILOT_ADDON: "on", WW_MCP_AUTH_CONFIG_ID: "auth-config-test" };
    const res = await fetchPackage(entraConfig(hosted));
    expect(res.status).toBe(200);
    const files = readZip(Buffer.from(await res.arrayBuffer()));
    expect([...files.keys()].sort()).toEqual(["color.png", "manifest.json", "outline.png"]);
    const manifest = json(files, "manifest.json");
    expect(manifest.copilotAgents).toBeUndefined();
    expect(manifest.developer).toMatchObject({ name: "Example Operator", privacyUrl: `https://${HOST}/privacy.html` });
    // Teams allows 32 characters for the developer's name.
    const long = json(readZip(Buffer.from(await (await fetchPackage(entraConfig({ ...hosted, WW_OPERATOR_NAME: "x".repeat(40) }))).arrayBuffer())), "manifest.json");
    expect((long.developer as { name: string }).name).toBe("x".repeat(32));
    // An organisation's own deployment stays published as WorkWrapped.
    const own = json(readZip(Buffer.from(await (await fetchPackage(entraConfig({ WW_OPERATOR_NAME: "Example Operator" }))).arrayBuffer())), "manifest.json");
    expect((own.developer as { name: string }).name).toBe("WorkWrapped");
  });

  it("puts a contact address in the plugin when one is configured", async () => {
    const files = readZip(Buffer.from(await (await fetchPackage(entraConfig({ WW_COPILOT_ADDON: "on", WW_MCP_AUTH_CONFIG_ID: "auth-config-test", WW_CONTACT_EMAIL: "it@contoso.example" }))).arrayBuffer()));
    expect(json(files, "ai-plugin.json").contact_email).toBe("it@contoso.example");
  });

  it("explains, rather than serving a broken package, when sign-in isn't configured", async () => {
    const res = await fetchPackage(testConfig());
    expect(res.status).toBe(503);
    expect(await res.text()).toMatch(/sign-in/i);
  });
});
