import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { loadConfig, type ServerConfig } from "../config";
import { createHttpApp } from "../server";
import { MemoryLedgerStore } from "../store";
import { TEST_SECRET, testConfig } from "./helpers";

/**
 * The headers Azure Static Web Apps sent (the old apps/web/public/staticwebapp.config.json), which the
 * Express server must keep now that it serves the web app. The CSP gains only `worker-src 'self'`
 * (the pipeline's module worker); connect-src no longer needs the MCP origin, which is now 'self'.
 */
const SWA_CSP =
  "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://graph.microsoft.com https://login.microsoftonline.com https://*.sharepoint.com https://*.svc.ms; frame-src https://login.microsoftonline.com; frame-ancestors 'self' https://teams.microsoft.com https://*.teams.microsoft.com https://*.cloud.microsoft https://outlook.office.com https://outlook.office365.com https://*.office.com https://*.microsoft365.com; base-uri 'self'; form-action 'self' https://login.microsoftonline.com; object-src 'none'";
const SWA_HEADERS: Record<string, string> = {
  "content-security-policy": SWA_CSP,
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

const INDEX = "<!doctype html><title>WorkWrapped</title><div id=root></div>";
const REDIRECT = "<!doctype html><title>redirect bridge</title>";

function makeWebRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "ww-web-"));
  writeFileSync(join(root, "index.html"), INDEX);
  writeFileSync(join(root, "redirect.html"), REDIRECT);
  writeFileSync(join(root, "privacy.html"), "<!doctype html><title>privacy</title>");
  mkdirSync(join(root, "assets"));
  writeFileSync(join(root, "assets", "main-abc123.js"), "console.log('app')");
  writeFileSync(join(root, "assets", "font-abc123.woff2"), "wOF2");
  // A config.json left over from a Static Web Apps build must never be served: the route builds it.
  writeFileSync(join(root, "config.json"), JSON.stringify({ clientId: "stale-from-disk" }));
  return root;
}

const fakeVerifier: OAuthTokenVerifier = {
  verifyAccessToken: async () => {
    throw new Error("not used");
  },
};

async function listen(config: ServerConfig, webRoot: string): Promise<{ base: string; server: Server }> {
  const app = createHttpApp({ config, service: { store: new MemoryLedgerStore(), planner: null }, verifier: fakeVerifier, webRoot });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

describe("the server serves the web app (dev config)", () => {
  let root: string;
  let base: string;
  let server: Server;

  beforeAll(async () => {
    root = makeWebRoot();
    ({ base, server } = await listen(testConfig(), root));
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(root, { recursive: true, force: true });
  });

  it("serves index.html for / with the same security headers Static Web Apps sent", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    expect(await res.text()).toBe(INDEX);
    for (const [name, value] of Object.entries(SWA_HEADERS)) expect(res.headers.get(name), name).toBe(value);
    expect(res.headers.get("cache-control")).toBe("no-cache");
  });

  it("lets the page talk to itself and Microsoft, run its module worker and be framed by Teams", async () => {
    const csp = (await fetch(`${base}/`)).headers.get("content-security-policy") ?? "";
    const directive = (name: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? "";
    expect(directive("connect-src").split(" ")).toEqual(expect.arrayContaining(["'self'", "https://graph.microsoft.com", "https://login.microsoftonline.com"]));
    expect(directive("worker-src")).toBe("worker-src 'self'");
    expect(directive("frame-ancestors")).toContain("https://teams.microsoft.com");
  });

  it("falls back to index.html for app routes, as the Static Web Apps navigation fallback did", async () => {
    for (const path of ["/settings", "/report/rep_1", "/generate"]) {
      const res = await fetch(`${base}${path}`);
      expect(res.status, path).toBe(200);
      expect(await res.text(), path).toBe(INDEX);
      expect(res.headers.get("content-security-policy"), path).toBe(SWA_CSP);
    }
  });

  it("serves the sign-in redirect page and the privacy page with the same headers", async () => {
    const res = await fetch(`${base}/redirect.html`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(REDIRECT);
    expect(res.headers.get("content-security-policy")).toBe(SWA_CSP);
    expect((await fetch(`${base}/privacy.html`)).status).toBe(200);
  });

  it("caches hashed assets for good and serves fonts with their type", async () => {
    const js = await fetch(`${base}/assets/main-abc123.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(js.headers.get("content-type")).toMatch(/javascript/);
    const font = await fetch(`${base}/assets/font-abc123.woff2`);
    expect(font.headers.get("content-type")).toBe("font/woff2");
  });

  it("answers 404 for unknown files instead of the app page", async () => {
    for (const path of ["/assets/missing.js", "/missing.png", "/nope.css", "/missing.html", "/missing.json"]) {
      const res = await fetch(`${base}${path}`);
      expect(res.status, path).toBe(404);
      expect(await res.text(), path).not.toBe(INDEX);
    }
  });

  it("keeps the MCP and API endpoints out of the fallback", async () => {
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
    expect((await fetch(`${base}/api/unknown`)).status).toBe(404);
    expect((await fetch(`${base}/.well-known/oauth-protected-resource`)).status).toBe(404);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });

  it("builds /config.json from settings, never from a file on disk, and never caches it", async () => {
    const res = await fetch(`${base}/config.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.clientId).toBeUndefined();
    expect(body.tenantId).toBe("organizations");
  });
});

describe("/config.json in an Entra deployment", () => {
  const TENANT = "aaaaaaaa-0000-0000-0000-000000000001";
  const API = "cccccccc-0000-0000-0000-000000000003";
  const WEB = "eeeeeeee-0000-0000-0000-000000000005";
  let root: string;

  beforeAll(() => {
    root = makeWebRoot();
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const entra = (env: Record<string, string> = {}) =>
    loadConfig({
      WW_AUTH: "entra",
      WW_STORE: "memory",
      WW_ENTRA_TENANT_ID: TENANT,
      WW_ENTRA_CLIENT_ID: API,
      WW_LINK_SECRET: TEST_SECRET,
      WW_PUBLIC_URL: "https://ww.example",
      WW_WEB_ORIGIN: "https://ww.example",
      ...env,
    });

  it("names the web client, the tenant, this server as the MCP origin and the API scope", async () => {
    const { base, server } = await listen(entra({ WW_WEB_CLIENT_ID: WEB, WW_ENTRA_AUDIENCES: `api://${TENANT}/workwrapped-x,${API}` }), root);
    try {
      const res = await fetch(`${base}/config.json`);
      expect(res.headers.get("cache-control")).toBe("no-store");
      // The scope names the API by its application (client) id, not its Application ID URI: see the next test.
      expect(await res.json()).toEqual({ clientId: WEB, tenantId: TENANT, mcpOrigin: "https://ww.example", apiScope: `${API}/access_as_user` });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("uses the API registration as the web client when there is only one registration, asking for the scope by GUID app id", async () => {
    // One registration asking for a token for itself: Entra accepts only the GUID app id as the resource (AADSTS90009).
    const { base, server } = await listen(entra({ WW_ENTRA_AUDIENCES: `api://${TENANT}/workwrapped-x,${API}` }), root);
    try {
      expect(await (await fetch(`${base}/config.json`)).json()).toEqual({ clientId: API, tenantId: TENANT, mcpOrigin: "https://ww.example", apiScope: `${API}/access_as_user` });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("reads the web root from WW_WEB_ROOT", () => {
    expect(entra({ WW_WEB_ROOT: root }).webRoot).toBe(root);
  });
});
