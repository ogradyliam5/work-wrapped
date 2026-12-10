import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { loadConfig, type ServerConfig } from "../config";
import { createHttpApp } from "../server";
import { createSetupPendingApp, isSetupPending } from "../setup-pending";
import { webRuntimeConfig } from "../web";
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

describe("the hosted service (WW_HOSTED=on, work-wrapped-hosted)", () => {
  const API = "cccccccc-0000-0000-0000-000000000003";
  const ADD = "https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=cccccccc-0000-0000-0000-000000000003&scope=openid%20https%3A%2F%2Fgraph.microsoft.com%2FUser.Read&redirect_uri=https%3A%2F%2Fww.example%2Fadded";
  const PUBLIC = fileURLToPath(new URL("../../../web/public/", import.meta.url));
  let root: string;

  beforeAll(() => {
    root = makeWebRoot();
    // The web app's real privacy and terms pages, so a change to them can't silently drop the operator.
    for (const page of ["privacy.html", "terms.html"]) copyFileSync(join(PUBLIC, page), join(root, page));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const config = (env: Record<string, string> = {}) =>
    loadConfig({
      WW_AUTH: "entra",
      WW_STORE: "memory",
      WW_ENTRA_TENANT_ID: "organizations",
      WW_ENTRA_CLIENT_ID: API,
      WW_ENTRA_AUDIENCES: `api://aaaaaaaa-0000-0000-0000-000000000001/workwrapped-x,${API}`,
      WW_LINK_SECRET: TEST_SECRET,
      WW_PUBLIC_URL: "https://ww.example",
      WW_WEB_ORIGIN: "https://ww.example",
      WW_HOSTED: "on",
      WW_OPERATOR_NAME: "Example <Operator> & Co",
      WW_OPERATOR_CONTACT_URL: "https://operator.example/contact?a=1&b=2",
      WW_ADD_TO_ORGANISATION_URL: ADD,
      // Asked for, and refused: the hosted service never runs the add-on or server builds.
      WW_SERVER_BUILDS: "on",
      WW_COPILOT_ADDON: "on",
      WW_MCP_AUTH_CONFIG_ID: "auth-config-test",
      ...env,
    });

  async function withServer<T>(env: Record<string, string>, run: (base: string) => Promise<T>): Promise<T> {
    const { base, server } = await listen(config(env), root);
    try {
      return await run(base);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  }

  it("turns the Copilot add-on and server builds off whatever the other settings say", () => {
    const c = config();
    expect(c.hosted).toBe(true);
    expect(c.serverBuilds).toBe(false);
    expect(c.copilotAddOn).toBe(false);
    expect(loadConfig({ WW_AUTH: "dev", WW_LINK_SECRET: TEST_SECRET }).hosted).toBe(false);
  });

  it("tells the web app it is hosted, who runs it and how an admin adds it; any work account signs in; no API scope or MCP origin", async () => {
    await withServer({}, async (base) => {
      expect(await (await fetch(`${base}/config.json`)).json()).toEqual({
        clientId: API,
        tenantId: "organizations",
        hosted: true,
        operatorName: "Example <Operator> & Co",
        operatorContactUrl: "https://operator.example/contact?a=1&b=2",
        addToOrganisationUrl: ADD,
      });
    });
  });

  it("drops a contact or consent address that isn't https", async () => {
    await withServer({ WW_OPERATOR_CONTACT_URL: "javascript:alert(1)", WW_ADD_TO_ORGANISATION_URL: "http://login.example/adminconsent" }, async (base) => {
      const body = (await (await fetch(`${base}/config.json`)).json()) as Record<string, unknown>;
      expect(body.operatorContactUrl).toBeUndefined();
      expect(body.addToOrganisationUrl).toBeUndefined();
      expect(body.operatorName).toBe("Example <Operator> & Co");
      expect(await (await fetch(`${base}/privacy.html`)).text()).not.toContain("javascript:");
    });
  });

  it("answers 404 on every MCP and API endpoint", async () => {
    await withServer({}, async (base) => {
      const json = { "content-type": "application/json" };
      const initialize = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
      const calls: [string, string, RequestInit][] = [
        ["POST", "/mcp", { method: "POST", headers: { ...json, accept: "application/json, text/event-stream" }, body: initialize }],
        ["GET", "/mcp", {}],
        ["DELETE", "/mcp", { method: "DELETE" }],
        ["GET", "/.well-known/oauth-protected-resource", {}],
        ["GET", "/.well-known/oauth-protected-resource/mcp", {}],
        ["POST", "/api/export/verify", { method: "POST", headers: json, body: JSON.stringify({ token: "x" }) }],
      ];
      for (const [method, path, init] of calls) {
        const res = await fetch(`${base}${path}`, init);
        expect(res.status, `${method} ${path}`).toBe(404);
        expect(await res.text(), `${method} ${path}`).not.toBe(INDEX);
      }
      expect((await fetch(`${base}/`)).status).toBe(200);
      expect((await fetch(`${base}/healthz`)).status).toBe(200);
    });
  });

  it("forwards an admin back from Microsoft's consent page to #/added, keeping only a refusal's error code", async () => {
    await withServer({}, async (base) => {
      const ok = await fetch(`${base}/added?admin_consent=True&tenant=dddddddd-0000-0000-0000-000000000004&scope=openid`, { redirect: "manual" });
      expect(ok.status).toBe(302);
      expect(ok.headers.get("location")).toBe("/#/added");
      const refused = await fetch(`${base}/added?error=access_denied&error_description=AADSTS65004%3A+User+declined`, { redirect: "manual" });
      expect(refused.headers.get("location")).toBe("/#/added?error=access_denied");
      const odd = await fetch(`${base}/added?error=${encodeURIComponent("x\"><script>")}`, { redirect: "manual" });
      expect(odd.headers.get("location")).toBe("/#/added?error=unknown");
    });
  });

  it("names the operator, with a link to reach them, on the privacy and terms pages instead of 'your organisation runs it'", async () => {
    await withServer({}, async (base) => {
      for (const page of ["privacy.html", "terms.html"]) {
        const res = await fetch(`${base}/${page}`);
        expect(res.status, page).toBe(200);
        expect(res.headers.get("content-type"), page).toMatch(/text\/html/);
        expect(res.headers.get("content-security-policy"), page).toBe(SWA_CSP);
        const html = await res.text();
        expect(html, page).toContain("Example &lt;Operator&gt; &amp; Co");
        expect(html, page).not.toContain("Example <Operator>");
        expect(html, page).toContain('href="https://operator.example/contact?a=1&amp;b=2"');
        expect(html, page).toMatch(/<footer[\s\S]*Example &lt;Operator&gt; &amp; Co[\s\S]*<\/footer>/);
        expect(html, page).not.toMatch(/inside its own Microsoft 365\s+tenant|provided by your organisation|Microsoft 365 Copilot/);
        expect(html, page).not.toMatch(/data-ww-/);
      }
    });
  });

  it("serves the hosted privacy and terms pages however the path is spelled, never the files as they are", async () => {
    await withServer({}, async (base) => {
      // express.static decodes and normalises the path, so each of these would otherwise reach the raw file.
      for (const path of ["/%70rivacy.html", "/privacy%2Ehtml", "/%74erms.html", "//privacy.html", "/assets/..%2Fprivacy.html", "/PRIVACY.HTML"]) {
        const res = await fetch(`${base}${path}`);
        expect(res.status, path).toBe(200);
        const html = await res.text();
        expect(html, path).toContain("Example &lt;Operator&gt; &amp; Co");
        expect(html, path).not.toMatch(/data-ww-/);
      }
    });
  });

  it("puts an operator name or contact address with $ replacement patterns ($&, $', $`, $$) in as written", async () => {
    const name = "Cash $& Carry $' Co $` and $$";
    const contact = "https://operator.example/$&/$'/$$";
    await withServer({ WW_OPERATOR_NAME: name, WW_OPERATOR_CONTACT_URL: contact }, async (base) => {
      for (const page of ["privacy.html", "terms.html"]) {
        const html = await (await fetch(`${base}/${page}`)).text();
        expect(html, page).toContain("Cash $&amp; Carry $&#39; Co $` and $$");
        expect(html, page).toContain('href="https://operator.example/$&amp;/$&#39;/$$"');
        expect(html, page).not.toMatch(/data-ww-/);
      }
    });
  });

  it("says on the privacy page who runs the service, what it and Azure App Service log, and how to reach the operator", async () => {
    await withServer({}, async (base) => {
      const html = await (await fetch(`${base}/privacy.html`)).text();
      const body = html.slice(0, html.indexOf("<footer"));
      expect(body).toMatch(/run by\s+Example &lt;Operator&gt; &amp; Co/);
      expect(body).toMatch(/IP address/);
      expect(body).toMatch(/Azure App Service/);
      expect(body).toMatch(/platform logs/);
      expect(body).toMatch(/no analytics, advertising or tracking cookies/);
      // The contact link in the text itself, not only in the footer.
      expect(body).toContain('href="https://operator.example/contact?a=1&amp;b=2"');
    });
  });

  it("leaves the privacy and terms pages as they are in an organisation's own deployment", async () => {
    const { base, server } = await listen(config({ WW_HOSTED: "off" }), root);
    try {
      for (const page of ["privacy.html", "terms.html"]) {
        const html = await (await fetch(`${base}/${page}`)).text();
        expect(html, page).toBe(readFileSync(join(PUBLIC, page), "utf8"));
        expect(html, page).not.toContain("Example");
      }
      // ...and /added is just an app route there (nothing registered it as a redirect URI).
      const added = await fetch(`${base}/added`, { redirect: "manual" });
      expect(added.status).toBe(200);
      expect(await added.text()).toBe(INDEX);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe("the /config.json contract (docs/deployment.md)", () => {
  const docs = readFileSync(fileURLToPath(new URL("../../../../docs/deployment.md", import.meta.url)), "utf8");
  const contract = docs.slice(docs.indexOf("## Reference: the release contract"));

  it("documents every field the server can send, and the release asset names", () => {
    expect(docs.indexOf("## Reference: the release contract")).toBeGreaterThan(0);
    const base = { WW_AUTH: "entra", WW_STORE: "memory", WW_ENTRA_CLIENT_ID: "cccccccc-0000-0000-0000-000000000003", WW_LINK_SECRET: TEST_SECRET, WW_PUBLIC_URL: "https://ww.example" };
    const own = webRuntimeConfig(loadConfig({ ...base, WW_ENTRA_TENANT_ID: "aaaaaaaa-0000-0000-0000-000000000001" }));
    const hosted = webRuntimeConfig(
      loadConfig({ ...base, WW_ENTRA_TENANT_ID: "organizations", WW_HOSTED: "on", WW_OPERATOR_NAME: "x", WW_OPERATOR_CONTACT_URL: "https://x.example", WW_ADD_TO_ORGANISATION_URL: "https://login.example/a" }),
    );
    for (const key of new Set([...Object.keys(own), ...Object.keys(hosted)])) expect(contract, key).toContain(`| \`${key}\` |`);
    for (const asset of ["workwrapped-app.zip", "main.json", "portal.json", "createUiDefinition.json", "SHA256SUMS.txt"]) expect(contract, asset).toContain(`\`${asset}\``);
  });
});

describe("setup-pending mode (after Azure portal deploy, before nextStepCommand)", () => {
  it("activates only when WW_AUTH=entra and WW_ENTRA_CLIENT_ID is empty", () => {
    expect(isSetupPending({ WW_AUTH: "entra" })).toBe(true);
    expect(isSetupPending({ WW_AUTH: "entra", WW_ENTRA_CLIENT_ID: "   " })).toBe(true);
    expect(isSetupPending({ WW_AUTH: "entra", WW_ENTRA_CLIENT_ID: "cccccccc-0000-0000-0000-000000000003" })).toBe(false);
    expect(isSetupPending({ WW_AUTH: "dev" })).toBe(false);
  });

  it("answers /healthz and a clear setup page on /, while keeping /mcp, /api, /config.json and /teams-app.zip fail-closed (503)", async () => {
    const app = createSetupPendingApp();
    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const health = await fetch(`${base}/healthz`);
      expect(health.status).toBe(200);
      expect(await health.json()).toMatchObject({ status: "ok", setupPending: true });

      const home = await fetch(`${base}/`);
      expect(home.status).toBe(200);
      expect(home.headers.get("content-security-policy")).toBeTruthy();
      const html = await home.text();
      expect(html).toContain("nextStepCommand");
      expect(html).toContain("adminConsentUrl");

      for (const path of ["/config.json", "/teams-app.zip", "/mcp", "/api/export/verify", "/.well-known/oauth-protected-resource"]) {
        const res = await fetch(`${base}${path}`, { method: path === "/mcp" || path.startsWith("/api") ? "POST" : "GET" });
        expect(res.status, path).toBe(503);
      }
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
