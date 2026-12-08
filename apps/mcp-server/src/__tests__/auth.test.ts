import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK, type JWTVerifyGetKey } from "jose";
import { credentialLogLine, loadConfig, type ServerConfig } from "../config";
import { createEntraTokenVerifier, describeRejectedToken } from "../auth/entra";
import { clearOboCache, ConsentRequiredError, createJobTokenProvider, createOboTokenProvider, qualifyScopes, SignInExpiredError } from "../auth/obo";
import { clientAuthFields, credentialStatus, CredentialUnavailableError, managedIdentityAssertion } from "../auth/credential";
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
    // An explicit key must be strong; an unset one comes from the key file (link-key.test.ts).
    expect(() => loadConfig({ WW_AUTH: "entra", WW_ENTRA_TENANT_ID: TENANT, WW_ENTRA_CLIENT_ID: CLIENT, WW_LINK_SECRET: "too-short" })).toThrow(/WW_LINK_SECRET/);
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

  it("logs only routing claims for a rejected token: never the token, user id or name", async () => {
    const t = await token({}, { aud: "api://someone-else" });
    const line = describeRejectedToken(t);
    expect(line).toContain("aud=api://someone-else");
    expect(line).toContain("azp=copilot-app");
    expect(line).toContain(`tid=${TENANT}`);
    expect(line).toContain("scp=access_as_user");
    expect(line).toContain("iss=https://login.microsoftonline.com/");
    expect(line).not.toContain(OID);
    expect(line).not.toContain("Alice");
    expect(line).not.toContain(t.split(".")[2]!);
    expect(describeRejectedToken("garbage")).toBe("not a JWT");
  });

  it("writes the routing claims of a rejected token to the server log", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const t = await token({ scp: "User.Read" });
      await expect(verifier().verifyAccessToken(t)).rejects.toThrow();
      const logged = warn.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(logged).toMatch(/\[auth\] rejected .*scp=User\.Read/);
      expect(logged).not.toContain(OID);
      expect(logged).not.toContain(t);
    } finally {
      warn.mockRestore();
    }
  });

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

  it("reports the credential kind on /healthz, never the credential", async () => {
    const base = await start(entraConfig({ WW_ENTRA_CLIENT_SECRET: "health-secret-value" }));
    const res = await fetch(`${base}/healthz`);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ credential: "secret", credentialCheck: expect.any(String) });
    expect(text).not.toContain("health-secret-value");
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

describe("OBO token provider: managed identity and consent", () => {
  const okFetch = (bodies: URLSearchParams[], signals: (AbortSignal | undefined)[] = []) =>
    (async (_url: string, init: RequestInit) => {
      bodies.push(new URLSearchParams(String(init.body)));
      signals.push(init.signal ?? undefined);
      return new Response(JSON.stringify({ access_token: "graph-token", expires_in: 3600 }), { status: 200 });
    }) as unknown as typeof fetch;

  it("qualifies bare Graph scopes", () => {
    expect(qualifyScopes(["Mail.ReadBasic", "offline_access", "api://x/y"])).toEqual(["api://x/y", "https://graph.microsoft.com/Mail.ReadBasic", "offline_access"]);
  });

  it.each([65001, 65004, 50076, 50079])("maps Entra error code %i to ConsentRequiredError carrying the scopes", async (code) => {
    clearOboCache();
    const entra = entraConfig({ WW_ENTRA_CLIENT_SECRET: "s3cret" }).entra!;
    const failing = (async () => new Response(JSON.stringify({ error: "invalid_grant", error_codes: [code] }), { status: 400 })) as unknown as typeof fetch;
    const err = await createOboTokenProvider(entra, `assertion-${code}`, { fetch: failing }).getToken(["Mail.ReadBasic"]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConsentRequiredError);
    expect((err as ConsentRequiredError).scopes).toEqual(["https://graph.microsoft.com/Mail.ReadBasic"]);
  });

  it("gives up on a token request after 20 seconds", async () => {
    clearOboCache();
    const entra = entraConfig({ WW_ENTRA_CLIENT_SECRET: "s3cret" }).entra!;
    const bodies: URLSearchParams[] = [];
    const signals: (AbortSignal | undefined)[] = [];
    const spy = vi.spyOn(AbortSignal, "timeout");
    try {
      await createOboTokenProvider(entra, "timeout-assertion", { fetch: okFetch(bodies, signals) }).getToken(["User.Read"]);
      expect(signals[0]).toBeInstanceOf(AbortSignal);
      expect(spy).toHaveBeenCalledWith(20_000);
    } finally {
      spy.mockRestore();
    }
  });

  it("authenticates with a managed-identity federated assertion instead of a secret", async () => {
    clearOboCache();
    const msiCalls: string[] = [];
    const msiFetch = (async (url: URL | string, init: RequestInit) => {
      msiCalls.push(String(url));
      expect((init.headers as Record<string, string>)["X-IDENTITY-HEADER"]).toBe("hdr");
      return new Response(JSON.stringify({ access_token: "mi-assertion", expires_on: String(Math.floor(Date.now() / 1000) + 3600) }), { status: 200 });
    }) as unknown as typeof fetch;
    const getAssertion = managedIdentityAssertion({ clientId: "mi-client", env: { IDENTITY_ENDPOINT: "http://127.0.0.1:1/msi/token", IDENTITY_HEADER: "hdr" }, fetch: msiFetch });
    const entra = { ...entraConfig().entra!, credential: { kind: "assertion" as const, getAssertion }, credentialKind: "managed-identity" as const };
    const bodies: URLSearchParams[] = [];
    expect(await createOboTokenProvider(entra, "assertion-1", { fetch: okFetch(bodies) }).getToken(["User.Read"])).toBe("graph-token");
    expect(await createOboTokenProvider(entra, "assertion-2", { fetch: okFetch(bodies) }).getToken(["User.Read"])).toBe("graph-token");
    expect(msiCalls).toHaveLength(1); // the assertion is cached
    expect(msiCalls[0]).toContain("resource=api%3A%2F%2FAzureADTokenExchange");
    expect(msiCalls[0]).toContain("client_id=mi-client");
    expect(bodies[0]?.get("client_assertion")).toBe("mi-assertion");
    expect(bodies[0]?.get("client_assertion_type")).toBe("urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
    expect(bodies[0]?.has("client_secret")).toBe(false);
    expect(bodies[0]?.get("scope")).toBe("https://graph.microsoft.com/User.Read");
  });

  it("falls back to the instance metadata service outside App Service", async () => {
    const urls: string[] = [];
    const imds = (async (url: URL | string, init: RequestInit) => {
      urls.push(String(url));
      expect((init.headers as Record<string, string>).Metadata).toBe("true");
      return new Response(JSON.stringify({ access_token: "imds-assertion", expires_in: "3600" }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await managedIdentityAssertion({ clientId: "mi-client", env: {}, fetch: imds })()).toBe("imds-assertion");
    expect(urls[0]).toMatch(/^http:\/\/169\.254\.169\.254\/metadata\/identity\/oauth2\/token\?/);
  });

  it("reports an unreachable or failing identity endpoint without the token", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(managedIdentityAssertion({ env: {}, fetch: down })()).rejects.toBeInstanceOf(CredentialUnavailableError);
    expect(credentialStatus.state).toBe("failed");
    const refused = (async () => new Response("{}", { status: 400 })) as unknown as typeof fetch;
    await expect(managedIdentityAssertion({ env: {}, fetch: refused })()).rejects.toThrow(/400/);
  });

  it("builds client authentication fields for either credential", async () => {
    expect(await clientAuthFields({ kind: "secret", secret: "s" })).toEqual({ client_secret: "s" });
    expect(await clientAuthFields({ kind: "assertion", getAssertion: async () => "a" })).toEqual({
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: "a",
    });
  });

  it("refuses the exchange when no credential is configured", async () => {
    clearOboCache();
    const entra = entraConfig().entra!;
    await expect(createOboTokenProvider(entra, "a", { fetch: okFetch([]) }).getToken(["User.Read"])).rejects.toBeInstanceOf(CredentialUnavailableError);
  });
});

describe("credential configuration", () => {
  it("prefers the managed identity over a client secret when both are set", () => {
    const config = entraConfig({ WW_MANAGED_IDENTITY_CLIENT_ID: "mi-client", WW_ENTRA_CLIENT_SECRET: "ignored-secret" });
    expect(config.entra?.credentialKind).toBe("managed-identity");
    expect(config.entra?.credential?.kind).toBe("assertion");
  });

  it("uses the client secret only as a local-development fallback, and nothing when neither is set", () => {
    expect(entraConfig({ WW_ENTRA_CLIENT_SECRET: "dev-secret" }).entra?.credentialKind).toBe("secret");
    expect(entraConfig().entra?.credentialKind).toBe("none");
  });

  it("logs which credential is in use, never its value", () => {
    const mi = entraConfig({ WW_MANAGED_IDENTITY_CLIENT_ID: "mi-client-0000", WW_ENTRA_CLIENT_SECRET: "super-secret-value" });
    const line = credentialLogLine(mi);
    expect(line).toMatch(/managed identity/i);
    expect(line).not.toContain("super-secret-value");
    expect(line).not.toContain("mi-client-0000");
    const secret = credentialLogLine(entraConfig({ WW_ENTRA_CLIENT_SECRET: "super-secret-value" }));
    expect(secret).toMatch(/client secret/i);
    expect(secret).not.toContain("super-secret-value");
    expect(credentialLogLine(entraConfig())).toMatch(/none/i);
    expect(credentialLogLine(loadConfig({ WW_AUTH: "dev" }))).toBe("");
  });
});

describe("job token provider (renewable, per build)", () => {
  const entra = () => entraConfig({ WW_ENTRA_CLIENT_SECRET: "s3cret" }).entra!;
  function endpoint(replies: Array<Record<string, unknown> & { status?: number }>) {
    const bodies: URLSearchParams[] = [];
    const f = (async (_url: string, init: RequestInit) => {
      bodies.push(new URLSearchParams(String(init.body)));
      const { status = 200, ...body } = replies.shift() ?? { error: "unexpected" };
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { f, bodies };
  }

  it("covers every scope it was granted with one token and asks for offline_access", async () => {
    const { f, bodies } = endpoint([{ access_token: "t1", refresh_token: "r1", expires_in: 3600, scope: "https://graph.microsoft.com/User.Read https://graph.microsoft.com/Calendars.ReadBasic offline_access" }]);
    const p = createJobTokenProvider(entra(), "assertion", { fetch: f });
    expect(await p.getToken(["User.Read", "Calendars.ReadBasic"])).toBe("t1");
    expect(await p.getToken(["Calendars.ReadBasic"])).toBe("t1");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.get("scope")?.split(" ")).toContain("offline_access");
  });

  it("keeps a consent refusal for a new scope as ConsentRequiredError, not an expired sign-in", async () => {
    let expired = 0;
    const { f } = endpoint([
      { access_token: "t1", refresh_token: "r1", expires_in: 3600, scope: "https://graph.microsoft.com/User.Read" },
      { status: 400, error: "invalid_grant", error_codes: [65001] },
    ]);
    const p = createJobTokenProvider(entra(), "assertion", { fetch: f, onExpired: () => expired++ });
    await p.getToken(["User.Read"]);
    await expect(p.getToken(["ChannelMessage.Read.All"])).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(p.expired).toBe(false);
    expect(expired).toBe(0);
  });

  it("uses and rotates the refresh token, then reports an expired sign-in when renewal is refused", async () => {
    let now = 1_000_000;
    let expired = 0;
    const { f, bodies } = endpoint([
      { access_token: "t1", refresh_token: "r1", expires_in: 3600, scope: "https://graph.microsoft.com/User.Read" },
      { access_token: "t2", refresh_token: "r2", expires_in: 3600, scope: "https://graph.microsoft.com/User.Read" },
      { status: 400, error: "interaction_required", error_codes: [50078] },
    ]);
    const p = createJobTokenProvider(entra(), "assertion", { fetch: f, now: () => now, onExpired: () => expired++ });
    expect(await p.getToken(["User.Read"])).toBe("t1");
    now += 3600_000;
    expect(await p.getToken(["User.Read"])).toBe("t2");
    expect(bodies[1]?.get("grant_type")).toBe("refresh_token");
    expect(bodies[1]?.get("refresh_token")).toBe("r1");
    now += 3600_000;
    await expect(p.getToken(["User.Read"])).rejects.toBeInstanceOf(SignInExpiredError);
    expect(bodies[2]?.get("refresh_token")).toBe("r2");
    expect(p.expired).toBe(true);
    expect(expired).toBe(1);
  });

  it("forgets its tokens when the build ends", async () => {
    const { f, bodies } = endpoint([
      { access_token: "t1", refresh_token: "r1", expires_in: 3600, scope: "https://graph.microsoft.com/User.Read" },
    ]);
    const p = createJobTokenProvider(entra(), "assertion", { fetch: f });
    await p.getToken(["User.Read"]);
    p.dispose();
    await expect(p.getToken(["User.Read"])).rejects.toThrow(/ended/);
    expect(bodies).toHaveLength(1);
  });
});
