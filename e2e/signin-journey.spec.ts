import { expect, test, type BrowserContext, type Route } from "@playwright/test";

/**
 * Real-sign-in journey with Microsoft Entra ID and Microsoft Graph stubbed at the network layer.
 * No real account, password or token is involved: the authorize endpoint answers with a fake
 * code, the token endpoint with an unsigned fake token, and Graph with a near-empty mailbox.
 *
 * Locally this runs against a dev server configured with a fake client id (port 5174). Against
 * a deployment (E2E_BASE_URL) the same stubs apply, because they intercept the browser's calls
 * to login.microsoftonline.com and graph.microsoft.com before they leave the machine.
 */

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:5174";
test.use({ baseURL: BASE });

const OID = "0e2e0000-0000-4000-8000-00000000a11c";
const b64url = (o: unknown) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS", "access-control-expose-headers": "*" };

async function stubEntra(context: BrowserContext, seen: { authorize: string[]; clientIds?: string[] }) {
  const nonces = new Map<string, string>();
  await context.route("https://login.microsoftonline.com/**", async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const tid = url.pathname.split("/")[1] ?? "common";
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.pathname.includes("/discovery/instance")) {
      return route.fulfill({
        headers: cors,
        json: {
          tenant_discovery_endpoint: `https://login.microsoftonline.com/${tid}/v2.0/.well-known/openid-configuration`,
          "api-version": "1.1",
          metadata: [{ preferred_network: "login.microsoftonline.com", preferred_cache: "login.windows.net", aliases: ["login.microsoftonline.com", "login.windows.net", "login.microsoft.com", "sts.windows.net"] }],
        },
      });
    }
    if (url.pathname.endsWith("/.well-known/openid-configuration")) {
      const root = `https://login.microsoftonline.com/${tid}`;
      return route.fulfill({
        headers: cors,
        json: {
          issuer: `${root}/v2.0`,
          authorization_endpoint: `${root}/oauth2/v2.0/authorize`,
          token_endpoint: `${root}/oauth2/v2.0/token`,
          end_session_endpoint: `${root}/oauth2/v2.0/logout`,
          jwks_uri: `${root}/discovery/v2.0/keys`,
          response_modes_supported: ["query", "fragment", "form_post"],
        },
      });
    }
    if (url.pathname.endsWith("/oauth2/v2.0/authorize")) {
      const q = url.searchParams;
      seen.authorize.push(q.get("redirect_uri") ?? "");
      seen.clientIds?.push(q.get("client_id") ?? "");
      const code = `e2e-code-${nonces.size}`;
      nonces.set(code, q.get("nonce") ?? "");
      const response = new URLSearchParams({ code, state: q.get("state") ?? "", client_info: b64url({ uid: OID, utid: tid }), session_state: "e2e" });
      const sep = q.get("response_mode") === "query" ? "?" : "#";
      const target = `${q.get("redirect_uri")}${sep}${response.toString()}`;
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Signing in</title><script>location.replace(${JSON.stringify(target)})</script>` });
    }
    if (url.pathname.endsWith("/oauth2/v2.0/token")) {
      const form = new URLSearchParams(req.postData() ?? "");
      const clientId = form.get("client_id") ?? "";
      const scope = (form.get("scope") ?? "").split(" ").filter((s) => s && !["openid", "profile", "offline_access"].includes(s)).join(" ");
      const now = Math.floor(Date.now() / 1000);
      const idToken = [
        b64url({ alg: "none", typ: "JWT" }),
        b64url({ aud: clientId, iss: `https://login.microsoftonline.com/${tid}/v2.0`, iat: now, nbf: now, exp: now + 3600, name: "Test Person", preferred_username: "test.person@contoso.example", oid: OID, sub: OID, tid, nonce: nonces.get(form.get("code") ?? "") ?? "", ver: "2.0" }),
        "e2e",
      ].join(".");
      return route.fulfill({
        headers: cors,
        json: { token_type: "Bearer", scope, expires_in: 3600, ext_expires_in: 3600, access_token: `e2e-access-${now}`, refresh_token: "e2e-refresh", id_token: idToken, client_info: b64url({ uid: OID, utid: tid }) },
      });
    }
    return route.fulfill({ status: 404, headers: cors, body: "not stubbed" });
  });
}

async function stubGraph(context: BrowserContext, opts: { failMe?: boolean } = {}) {
  await context.route("https://graph.microsoft.com/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname.replace(/^\/(v1\.0|beta)/, "");
    if (opts.failMe && path === "/me") return route.fulfill({ status: 403, headers: cors, json: { error: { code: "Authorization_RequestDenied", message: "Insufficient privileges to complete the operation." } } });
    if (path === "/$batch") {
      const body = JSON.parse(req.postData() ?? "{}") as { requests?: Array<{ id: string }> };
      return route.fulfill({ headers: cors, json: { responses: (body.requests ?? []).map((r) => ({ id: r.id, status: 200, headers: { "Content-Type": "application/json" }, body: { value: [] } })) } });
    }
    if (path === "/me") return route.fulfill({ headers: cors, json: { id: OID, displayName: "Test Person", givenName: "Test", mail: "test.person@contoso.example", userPrincipalName: "test.person@contoso.example" } });
    if (path === "/me/mailboxSettings") return route.fulfill({ headers: cors, json: { timeZone: "GMT Standard Time", language: { locale: "en-IE", displayName: "English (Ireland)" } } });
    if (path === "/search/query") return route.fulfill({ headers: cors, json: { value: [{ searchTerms: [], hitsContainers: [{ hits: [], total: 0, moreResultsAvailable: false }] }] } });
    if (req.method() === "PUT") return route.fulfill({ status: 201, headers: cors, json: { id: "e2e-item" } });
    if (path.startsWith("/me/drive")) return route.fulfill({ status: 404, headers: cors, json: { error: { code: "itemNotFound", message: "not found" } } });
    return route.fulfill({ headers: cors, json: { value: [] } });
  });
}

const REDIRECT_URI = new URL("redirect.html", `${BASE}/`).href; // must match a registered SPA redirect URI exactly

test("Microsoft sign-in: a same-tab redirect comes straight back and generation starts", async ({ page, context }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const seen = { authorize: [] as string[] };
  await stubEntra(context, seen);
  await stubGraph(context);
  const popups: string[] = [];
  page.on("popup", (p) => popups.push(p.url()));

  await page.goto("/#/setup?source=graph");
  await expect(page.getByRole("heading", { name: "Set up your Wrapped" })).toBeVisible();
  await page.getByRole("button", { name: "Sign in and generate my Wrapped" }).click();

  // Microsoft → redirect.html → back to #/generate in the same tab, then the story opens.
  await page.waitForURL(/#\/wrapped\//, { timeout: 45_000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}-signin-story.png` });
  expect(popups).toEqual([]);
  expect(seen.authorize).toEqual([REDIRECT_URI]);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("inside a frame (like a Teams tab) sign-in uses a popup that hands back and closes itself", async ({ page, context }, info) => {
  const seen = { authorize: [] as string[] };
  await stubEntra(context, seen);
  await stubGraph(context);
  // A same-site host page framing the app, standing in for Teams/Outlook.
  const host = new URL("frame-host-e2e.html", `${BASE}/`).href;
  await context.route(host, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Host</title><iframe id="app" src="./#/setup?source=graph" style="width:1200px;height:860px;border:0"></iframe>` }));

  await page.goto(host);
  const app = page.frameLocator("#app");
  await expect(app.getByRole("heading", { name: "Set up your Wrapped" })).toBeVisible();
  const popupPromise = page.waitForEvent("popup");
  await app.getByRole("button", { name: "Sign in and generate my Wrapped" }).click();
  const popup = await popupPromise;
  const closed = await popup.waitForEvent("close", { timeout: 15_000 }).then(() => true, () => false);
  if (!closed) {
    await popup.screenshot({ path: `e2e/screenshots/${info.project.name}-signin-popup-stuck.png` }).catch(() => undefined);
    throw new Error(`Sign-in popup did not close. It shows ${popup.url()}`);
  }
  await expect.poll(() => page.frame({ url: /#\/wrapped\// }) !== null, { timeout: 45_000 }).toBe(true);
  expect(seen.authorize).toEqual([REDIRECT_URI]);
});

test("a failed real-data run offers to retry with your own data, not the sample", async ({ page, context }) => {
  await stubEntra(context, { authorize: [] });
  await stubGraph(context, { failMe: true });

  await page.goto("/#/setup?source=graph");
  await page.getByRole("button", { name: "Sign in and generate my Wrapped" }).click();

  await expect(page.getByRole("heading", { name: "That didn't finish" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: "Change settings and try again" }).click();
  await expect(page.getByRole("heading", { name: "Set up your Wrapped" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in and generate my Wrapped" })).toBeVisible();
});

test("a deployment's config.json switches sign-in on without rebuilding", async ({ page, context }) => {
  // Stands in for deploy.ps1 writing config.json next to a prebuilt, tenant-neutral web app.
  await context.route(new URL("config.json", `${BASE}/`).href, (route) => route.fulfill({ json: { clientId: "0e2e0000-0000-4000-8000-00000000c0f9", tenantId: "0e2e0000-0000-4000-8000-00000007e4a7" } }));
  const seen = { authorize: [] as string[], clientIds: [] as string[] };
  await stubEntra(context, seen);
  await stubGraph(context);
  await page.goto("/#/setup?source=graph");
  await page.getByRole("button", { name: "Sign in and generate my Wrapped" }).click();
  await page.waitForURL(/#\/wrapped\//, { timeout: 45_000 });
  expect(seen.clientIds).toEqual(["0e2e0000-0000-4000-8000-00000000c0f9"]);
});
