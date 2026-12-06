import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK, type JWTVerifyGetKey } from "jose";
import { loadConfig, type ServerConfig } from "../config";
import { createEntraTokenVerifier } from "../auth/entra";
import { clearOboCache, ConsentRequiredError, createOboTokenProvider } from "../auth/obo";
import { createIdentityResolver } from "../identity";
import { createHttpApp } from "../server";
import { MemoryLedgerStore } from "../store";
import { TEST_SECRET } from "./helpers";

const TENANT = "aaaaaaaa-0000-0000-0000-000000000001";
const OTHER_TENANT = "bbbbbbbb-0000-0000-0000-000000000002";
const CLIENT = "cccccccc-0000-0000-0000-000000000003";
const OID = "dddddddd-0000-0000-0000-000000000004";

let privateKey: CryptoKey;
let otherKey: CryptoKey;
let jwks: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair("RS256")).privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  jwks = createLocalJWKSet({ keys: [jwk] });
});

function entraConfig(env: Record<string, string> = {}): ServerConfig {
  return loadConfig({
    WW_AUTH: "entra",
    WW_STORE: "memory",
    WW_ENTRA_TENANT_ID: TENANT,
    WW_ENTRA_CLIENT_ID: CLIENT,
    WW_LINK_SECRET: TEST_SECRET,
    WW_PUBLIC_URL: "https://ww-mcp.example",
    WW_WEB_ORIGIN: "https://wrapped.example",
    ...env,
  });
}

async function token(
  claims: Record<string, unknown> = {},
  opts: { tid?: string; aud?: string; key?: CryptoKey; exp?: string | number; iss?: string } = {},
): Promise<string> {
  const tid = opts.tid ?? TENANT;
  return new SignJWT({ oid: OID, tid, scp: "access_as_user", name: "Alice", azp: "copilot-app", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(opts.iss ?? `https://login.microsoftonline.com/${tid}/v2.0`)
    .setAudience(opts.aud ?? `api://${CLIENT}`)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "10m")
    .sign(opts.key ?? privateKey);
}

describe("config", () => {
  it("requires a strong link secret and Entra ids in production mode", () => {
    expect(() => loadConfig({ WW_AUTH: "entra", WW_ENTRA_TENANT_ID: TENANT, WW_ENTRA_CLIENT_ID: CLIENT })).toThrow(/WW_LINK_SECRET/);
    expect(() => loadConfig({ WW_AUTH: "entra", WW_LINK_SECRET: TEST_SECRET })).toThrow(/WW_ENTRA_TENANT_ID/);
    const c = entraConfig();
    expect(c.entra?.audiences).toEqual([`api://${CLIENT}`, CLIENT]);
    expect(c.allowDemo).toBe(false);
    expect(c.allowedOrigins[0]).toBe("https://wrapped.example");
    expect(c.allowedOrigins[1]).toMatch(/^https:\/\/[0-9a-f]{64}\.widget-renderer\.usercontent\.microsoft$/);
  });
});

describe("Entra token verifier", () => {
  const verifier = () => createEntraTokenVerifier(entraConfig().entra!, { jwks });

  it("accepts a valid delegated token and resolves the user from oid", async () => {
    const info = await verifier().verifyAccessToken(await token());
    expect(info.scopes).toContain("access_as_user");
    expect(info.expiresAt).toBeGreaterThan(Date.now() / 1000);
    const identity = createIdentityResolver(entraConfig())(info);
    expect(identity).toMatchObject({ userId: OID, tenantId: TENANT, source: "entra" });
  });

  it("accepts v1 issuer tokens for an allowed tenant", async () => {
    await expect(verifier().verifyAccessToken(await token({}, { iss: `https://sts.windows.net/${TENANT}/` }))).resolves.toBeTruthy();
  });

  it.each([
    ["wrong audience", () => token({}, { aud: "api://someone-else" })],
    ["tenant not on the allow-list", () => token({}, { tid: OTHER_TENANT })],
    ["missing scope", () => token({ scp: "User.Read" })],
    ["app-only token (no scp)", () => token({ scp: undefined, roles: ["Admin"] })],
    ["expired", () => token({}, { exp: Math.floor(Date.now() / 1000) - 3600 })],
    ["signed by an unknown key", () => token({}, { key: otherKey })],
    ["wrong issuer", () => token({}, { iss: "https://evil.example/" })],
    ["no oid", () => token({ oid: undefined })],
    ["garbage", async () => "not-a-jwt"],
  ])("rejects: %s", async (_label, make) => {
    await expect(verifier().verifyAccessToken(await make())).rejects.toThrow();
  });

  it("enforces the optional client-app allow-list", async () => {
    const v = createEntraTokenVerifier(entraConfig({ WW_ENTRA_ALLOWED_CLIENT_APPS: "ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b" }).entra!, { jwks });
    await expect(v.verifyAccessToken(await token())).rejects.toThrow();
    await expect(v.verifyAccessToken(await token({ azp: "ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b" }))).resolves.toBeTruthy();
  });

  it("identity resolver refuses requests without verified claims", () => {
    const resolve = createIdentityResolver(entraConfig());
    expect(() => resolve(undefined)).toThrow(/sign in/i);
    expect(() => resolve({ token: "x", clientId: "", scopes: [], extra: {} })).toThrow();
  });
});

describe("HTTP endpoint in Entra mode", () => {
  let server: Server | undefined;
  afterEach(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    server = undefined;
  });

  async function start(config = entraConfig()) {
    const app = createHttpApp({ config, service: { store: new MemoryLedgerStore() }, verifier: createEntraTokenVerifier(config.entra!, { jwks }) });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server!.once("listening", () => r()));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  const rpc = (method: string, params: Record<string, unknown> = {}) =>
    JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const headers = (extra: Record<string, string> = {}) => ({ "content-type": "application/json", accept: "application/json, text/event-stream", ...extra });

  it("rejects unauthenticated and invalid tokens with 401 + resource metadata", async () => {
    const base = await start();
    const noToken = await fetch(`${base}/mcp`, { method: "POST", headers: headers(), body: rpc("tools/list") });
    expect(noToken.status).toBe(401);
    expect(noToken.headers.get("www-authenticate")).toContain('resource_metadata="https://ww-mcp.example/.well-known/oauth-protected-resource/mcp"');

    const bad = await fetch(`${base}/mcp`, { method: "POST", headers: headers({ authorization: `Bearer ${await token({}, { aud: "api://x" })}` }), body: rpc("tools/list") });
    expect(bad.status).toBe(401);
    expect(await bad.text()).not.toContain(OID);

    const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
    expect(prm).toMatchObject({ resource: "https://ww-mcp.example/mcp", scopes_supported: [`api://${CLIENT}/access_as_user`] });
  });

  it("serves tools to a valid token and isolates by oid", async () => {
    const base = await start();
    const auth = { authorization: `Bearer ${await token()}` };
    const list = await fetch(`${base}/mcp`, { method: "POST", headers: headers(auth), body: rpc("tools/list") });
    expect(list.status).toBe(200);
    const body = (await list.json()) as { result: { tools: { name: string }[] } };
    expect(body.result.tools.map((t) => t.name)).toContain("open_wrapped");

    const status = await fetch(`${base}/mcp`, { method: "POST", headers: headers(auth), body: rpc("tools/call", { name: "get_wrapped_status", arguments: {} }) });
    const json = (await status.json()) as { result: { structuredContent: { hasReport: boolean; demoAvailable: boolean } } };
    expect(json.result.structuredContent).toMatchObject({ hasReport: false, demoAvailable: false });
  });

  it("limits CORS to configured origins", async () => {
    const base = await start();
    const ok = await fetch(`${base}/mcp`, { method: "OPTIONS", headers: { origin: "https://wrapped.example", "access-control-request-method": "POST" } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://wrapped.example");
    const evil = await fetch(`${base}/mcp`, { method: "POST", headers: headers({ origin: "https://evil.example" }), body: rpc("tools/list") });
    expect(evil.status).toBe(403);
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("returns 401 consent_required when the OBO exchange needs consent", async () => {
    clearOboCache();
    const config = entraConfig({ WW_STORE: "onedrive", WW_ENTRA_CLIENT_SECRET: "s3cret" });
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith("https://login.microsoftonline.com/")) {
        return new Response(JSON.stringify({ error: "invalid_grant", suberror: "consent_required", error_codes: [65001] }), { status: 400 });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      const { OneDriveLedgerAdapter } = await import("../onedrive-store");
      const app = createHttpApp({ config, service: { store: new OneDriveLedgerAdapter(config.entra!) }, verifier: createEntraTokenVerifier(config.entra!, { jwks }) });
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((r) => server!.once("listening", () => r()));
      const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
      const res = await realFetch(`${base}/mcp`, {
        method: "POST",
        headers: headers({ authorization: `Bearer ${await token()}` }),
        body: rpc("tools/call", { name: "get_wrapped_status", arguments: {} }),
      });
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain("consent_required");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("OBO token provider", () => {
  it("exchanges, caches and maps consent errors", async () => {
    clearOboCache();
    const entra = entraConfig({ WW_ENTRA_CLIENT_SECRET: "s3cret" }).entra!;
    const calls: URLSearchParams[] = [];
    const ok = (async (_url: string, init: RequestInit) => {
      calls.push(new URLSearchParams(String(init.body)));
      return new Response(JSON.stringify({ access_token: "graph-token", expires_in: 3600 }), { status: 200 });
    }) as unknown as typeof fetch;
    const provider = createOboTokenProvider(entra, "user-assertion", { fetch: ok });
    expect(await provider.getToken(["https://graph.microsoft.com/Files.ReadWrite.AppFolder"])).toBe("graph-token");
    expect(await provider.getToken(["https://graph.microsoft.com/Files.ReadWrite.AppFolder"])).toBe("graph-token");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    expect(calls[0]?.get("requested_token_use")).toBe("on_behalf_of");
    expect(calls[0]?.get("assertion")).toBe("user-assertion");

    const consent = (async () => new Response(JSON.stringify({ error: "interaction_required" }), { status: 400 })) as unknown as typeof fetch;
    await expect(createOboTokenProvider(entra, "other", { fetch: consent }).getToken(["x"])).rejects.toBeInstanceOf(ConsentRequiredError);
  });
});
