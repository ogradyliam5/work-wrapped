import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GRAPH_SCOPES } from "../packages/graph/src/scopes";

/**
 * Checks on the compiled template (infra/main.json, from `az bicep build --file infra/main.bicep`).
 * What-if can't preview Microsoft Graph resources, so idempotency is checked here, on the JSON.
 */
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const template = JSON.parse(readFileSync(new URL("./main.json", import.meta.url), "utf8")) as Json;
const resources = (template.resources ?? {}) as Record<string, Json>;
/** Resources of a type: Azure types carry no version (apiVersion is separate), Graph types end in @v1.0. */
const byType = (type: string) =>
  Object.entries(resources).filter(([, r]) => {
    const t = String(r.type);
    return t === type || t.startsWith(`${type}@`);
  });
/** Replaces each value that is exactly `[variables('x')]` with that variable's value, so checks read the values themselves. */
function resolveVars<T>(value: T): T {
  if (typeof value === "string") {
    const m = /^\[variables\('([A-Za-z0-9_]+)'\)\]$/.exec(value);
    const vars = template.variables as Json;
    return m && m[1]! in vars ? resolveVars(vars[m[1]!]) : value;
  }
  if (Array.isArray(value)) return value.map((v) => resolveVars(v)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveVars(v)])) as T;
  return value;
}
/** The one (non-existing) resource of a type, with its variables resolved. */
const one = (type: string): [string, Json] => {
  const found = byType(type).filter(([, r]) => !r.existing);
  expect(found.map(([k]) => k), type).toHaveLength(1);
  return [found[0]![0], resolveVars(found[0]![1])];
};
const text = JSON.stringify(template);

/** Inlines `variables('x')` in an expression (or any JSON value), so checks read the values themselves. */
function expand(value: unknown): string {
  let out = typeof value === "string" ? value : JSON.stringify(value);
  for (let i = 0; i < 10 && /variables\('/.test(out); i++) {
    out = out.replace(/variables\('([A-Za-z0-9_]+)'\)/g, (whole, key: string) => {
      const v = (template.variables as Json)[key];
      if (typeof v !== "string") return whole;
      return v.startsWith("[") && v.endsWith("]") ? v.slice(1, -1) : `'${v}'`;
    });
  }
  return out;
}

const GRAPH_APP_ID = "00000003-0000-0000-c000-000000000000";
const COPILOT_TOKEN_STORE = "ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b";
const TABLE_DATA_CONTRIBUTOR = "0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3";

/** The app settings the template writes: the settings module's `appSettings` parameter. */
function settingsModule(): Json {
  const found = byType("Microsoft.Resources/deployments").filter(([, r]) => r.properties?.parameters?.appSettings);
  expect(found).toHaveLength(1);
  return found[0]![1];
}
function settings(): Record<string, unknown> {
  return settingsModule().properties.parameters.appSettings.value as Record<string, unknown>;
}

/** Microsoft Graph applications a (nested) template declares. */
function graphApplicationsIn(t: Json): Json[] {
  return Object.values((t.resources ?? {}) as Record<string, Json> | Json[]).filter((r: Json) => String(r.type).startsWith("Microsoft.Graph/applications@") && !r.existing);
}
/** The module that declares the app registration a second time. */
function registrationStep2(): [string, Json] {
  const found = byType("Microsoft.Resources/deployments").filter(([, r]) => graphApplicationsIn(r.properties?.template ?? {}).length > 0);
  expect(found.map(([k]) => k)).toHaveLength(1);
  return found[0]!;
}

describe("infra/main.json", () => {
  it("is compiled from the Bicep with the Microsoft Graph extension", () => {
    expect(template.languageVersion).toBe("2.0");
    expect(Object.values(template.imports ?? template.extensions ?? {})).toEqual([expect.objectContaining({ provider: "MicrosoftGraph", version: "1.0.0" })]);
  });

  describe("parameters", () => {
    const p = template.parameters as Record<string, Json>;

    it("takes the wizard's few answers, with safe defaults", () => {
      expect(Object.keys(p).sort()).toEqual([
        "copilotAddOn",
        "copilotAuthConfigId",
        "copilotSsoApplicationIdUri",
        "customDomain",
        "location",
        "multiTenant",
        "name",
        "operatorContactUrl",
        "operatorName",
        "packageUrl",
        "tier",
      ]);
      expect(p.name).toMatchObject({ type: "string", defaultValue: "workwrapped", minLength: 3, maxLength: 20 });
      expect(p.location).toMatchObject({ type: "string", defaultValue: "[resourceGroup().location]" });
      expect(p.tier).toMatchObject({ type: "string", defaultValue: "free", allowedValues: ["free", "team", "organisation"] });
      expect(p.copilotAddOn).toMatchObject({ type: "bool", defaultValue: false });
      expect(p.customDomain).toMatchObject({ type: "string", defaultValue: "" });
      expect(p.copilotSsoApplicationIdUri).toMatchObject({ type: "string", defaultValue: "" });
      expect(p.copilotAuthConfigId).toMatchObject({ type: "string", defaultValue: "" });
      // The hosted service (work-wrapped-hosted) only: off, and nobody named, for an organisation's own deployment.
      expect(p.multiTenant).toMatchObject({ type: "bool", defaultValue: false });
      expect(p.operatorName).toMatchObject({ type: "string", defaultValue: "" });
      expect(p.operatorContactUrl).toMatchObject({ type: "string", defaultValue: "" });
    });

    it("runs a released package by default, never a branch", () => {
      expect(p.packageUrl!.type).toBe("string");
      expect(p.packageUrl!.defaultValue).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/(latest\/download|download\/v[^/]+)\/workwrapped-app\.zip$/);
    });

    it("holds no secrets: no secure parameters, and no parameter or setting named like one", () => {
      for (const [name, def] of Object.entries(p)) {
        expect(name, name).not.toMatch(/secret|password/i);
        expect(String(def.type).toLowerCase(), name).not.toMatch(/^secure/);
      }
      for (const name of Object.keys(settings())) expect(name, name).not.toMatch(/secret|password/i);
      expect(text).not.toMatch(/passwordCredentials|keyCredentials|newGuid\(|utcNow\(/);
    });
  });

  describe("tiers", () => {
    it("maps each tier to its App Service plan SKU", () => {
      expect(template.variables.tiers).toMatchObject({
        free: { sku: "F1", alwaysOn: false },
        team: { sku: "B1", alwaysOn: true },
        organisation: { sku: "P0v3", alwaysOn: true },
      });
      const [, plan] = one("Microsoft.Web/serverfarms");
      expect(plan.sku.name).toBe("[variables('tiers')[parameters('tier')].sku]");
      expect(plan.properties.reserved).toBe(true);
    });

    it("runs Node 24 on Linux from the release package, with F1's 32-bit worker and Always On above Free", () => {
      const [, site] = one("Microsoft.Web/sites");
      expect(site.kind).toBe("app,linux");
      const c = site.properties.siteConfig;
      expect(c.linuxFxVersion).toBe("NODE|24-lts");
      expect(c.appCommandLine).toBe("node src/server.mjs");
      expect(c.alwaysOn).toBe("[variables('tiers')[parameters('tier')].alwaysOn]");
      expect(c.use32BitWorkerProcess).toBe("[equals(parameters('tier'), 'free')]");
      expect(c.healthCheckPath).toBe("/healthz");
      expect(c.appSettings).toBeUndefined(); // set by the merging module, never replaced wholesale
      expect(site.properties.httpsOnly).toBe(true);
      expect(settings().WEBSITE_RUN_FROM_PACKAGE).toBe("[parameters('packageUrl')]");
    });

    it("never renames or recreates a resource when the tier changes", () => {
      for (const [key, r] of Object.entries(resources)) {
        expect(JSON.stringify(r.name ?? ""), key).not.toContain("parameters('tier')");
        expect(JSON.stringify(r.properties?.uniqueName ?? ""), key).not.toContain("parameters('tier')");
      }
    });

    it("adds Table storage, its role for the managed identity and autoscale (1-3) on Organisation only", () => {
      const org = "[equals(parameters('tier'), 'organisation')]";
      const [, storage] = one("Microsoft.Storage/storageAccounts");
      expect(storage.condition).toBe(org);
      expect(storage.properties).toMatchObject({ allowSharedKeyAccess: false, allowBlobPublicAccess: false, minimumTlsVersion: "TLS1_2", supportsHttpsTrafficOnly: true });
      expect(one("Microsoft.Storage/storageAccounts/tableServices/tables")[1].condition).toBe(org);
      const [, role] = one("Microsoft.Authorization/roleAssignments");
      expect(role.condition).toBe(org);
      expect(expand(role.properties.roleDefinitionId)).toContain(TABLE_DATA_CONTRIBUTOR);
      expect(role.properties.principalType).toBe("ServicePrincipal");
      const [, scale] = one("Microsoft.Insights/autoscalesettings");
      expect(scale.condition).toBe(org);
      const profile = scale.properties.profiles[0];
      expect(profile.capacity).toEqual({ minimum: "1", maximum: "3", default: "1" });
      const rules = profile.rules.map((r: Json) => [r.metricTrigger.metricName, r.metricTrigger.operator, r.metricTrigger.threshold, r.scaleAction.direction, r.scaleAction.value]);
      expect(rules).toEqual([
        ["CpuPercentage", "GreaterThan", 70, "Increase", "1"],
        ["CpuPercentage", "LessThan", 30, "Decrease", "1"],
      ]);
      const s = settings();
      expect(String(s.WW_JOB_TABLE_URL)).toMatch(/^\[if\(equals\(parameters\('tier'\), 'organisation'\)/);
      expect(String(s.WW_MAX_CONCURRENT_JOBS_TOTAL)).toMatch(/^\[if\(equals\(parameters\('tier'\), 'organisation'\)/);
    });

    it("binds a custom domain with a free managed certificate on Team and above only", () => {
      const domain = "[and(not(empty(parameters('customDomain'))), not(equals(parameters('tier'), 'free')))]";
      expect(one("Microsoft.Web/sites/hostNameBindings")[1].condition).toBe(domain);
      expect(one("Microsoft.Web/certificates")[1].condition).toBe(domain);
    });
  });

  describe("app settings", () => {
    it("merges into the settings already there, so a redeploy never wipes one the template doesn't own", () => {
      const mod = settingsModule();
      expect(mod.properties.parameters.currentAppSettings.value).toMatch(/^\[list\(.*'\/config\/appsettings'|^\[list\(format\('\{0\}\/config\/appsettings'/);
      const inner = mod.properties.template;
      const config = Object.values(inner.resources as Record<string, Json> | Json[]).find((r: Json) => r.type === "Microsoft.Web/sites/config")!;
      // Template-owned settings win; settings the template doesn't own (and optional ones left empty) are kept.
      expect(config.properties).toMatch(/^\[union\(parameters\('currentAppSettings'\), parameters\('appSettings'\)/);
    });

    it("passes the current settings to the module as a secure object, so their values (an admin's own secret) stay out of the deployment's parameters", () => {
      // A plain object parameter is stored in the nested deployment, readable by anyone with Reader on the group.
      expect(settingsModule().properties.template.parameters.currentAppSettings.type).toBe("secureObject");
    });

    it("configures the server for Entra sign-in, the managed identity and hosted mode, and never sets the link key", () => {
      const s = settings();
      expect(s).toMatchObject({ WW_AUTH: "entra", WW_HOST: "0.0.0.0", WW_STORE: "onedrive", WW_ALLOW_DEMO: "false", WW_ENTRA_REQUIRED_SCOPE: "access_as_user" });
      expect(s.WW_MANAGED_IDENTITY_CLIENT_ID).toMatch(/clientId/);
      for (const copilotAddOn of [false, true]) {
        const on = copilotAddOn ? "on" : "off";
        expect(deployed(s.WW_SERVER_BUILDS, { copilotAddOn }), "WW_SERVER_BUILDS").toBe(on);
        expect(deployed(s.WW_COPILOT_ADDON, { copilotAddOn }), "WW_COPILOT_ADDON").toBe(on);
      }
      expect(Object.keys(s)).not.toContain("WW_LINK_SECRET");
      expect(Object.keys(s)).not.toContain("WW_ENTRA_CLIENT_SECRET");
    });
  });

  describe("Microsoft Entra app registration", () => {
    it("declares every Microsoft Graph resource by its client-provided key, so a second deployment updates instead of duplicating", () => {
      const graph = Object.entries(resources).filter(([, r]) => String(r.type).startsWith("Microsoft.Graph/") && !r.existing);
      expect(graph.length).toBeGreaterThanOrEqual(3);
      for (const [key, r] of graph) {
        const type = String(r.type);
        if (type.startsWith("Microsoft.Graph/applications@")) expect(r.properties.uniqueName, key).toBeTruthy();
        else if (type.startsWith("Microsoft.Graph/applications/federatedIdentityCredentials@")) expect(r.properties.name, key).toMatch(/uniqueName/);
        else if (type.startsWith("Microsoft.Graph/servicePrincipals@")) expect(r.properties.appId, key).toBeTruthy();
        else throw new Error(`unexpected Graph resource ${key} (${type})`);
      }
      const [, app] = one("Microsoft.Graph/applications");
      expect(app.properties.uniqueName).not.toMatch(/newGuid|utcNow|deployment\(\)/);
      expect(deployed(app.properties.signInAudience, {})).toBe("AzureADMyOrg"); // the hosted service's is below
    });

    it("uses one registration for the web app and the API, so consent given at #/connect covers the on-behalf-of exchange", () => {
      const [appKey, app] = one("Microsoft.Graph/applications");
      const ref = `[reference('${appKey}').appId]`;
      expect(settings().WW_ENTRA_CLIENT_ID).toBe(ref);
      expect(settings().WW_WEB_CLIENT_ID).toBe(ref);
      expect(JSON.stringify(app.properties.spa.redirectUris)).toContain("/redirect.html");
      expect(JSON.stringify(app.properties.spa.redirectUris)).toContain("brk-multihub://");
      const scopes = app.properties.api.oauth2PermissionScopes as Json[];
      expect(scopes).toHaveLength(1);
      expect(scopes[0]).toMatchObject({ value: "access_as_user", type: "User", isEnabled: true });
      expect(expand(scopes[0]!.id)).toMatch(/^\[guid\(resourceGroup\(\)\.id, /); // deterministic: the same id on every deployment
      expect(app.properties.api.requestedAccessTokenVersion).toBe(2);
      expect(app.properties.isFallbackPublicClient).toBe(false);
    });

    it("requests the Graph delegated scopes WorkWrapped reads with, plus offline_access so a long build renews its token", () => {
      const [, app] = one("Microsoft.Graph/applications");
      const graph = (app.properties.requiredResourceAccess as Json[]).find((r) => expand(r.resourceAppId).includes(GRAPH_APP_ID))!;
      const names = (graph.resourceAccess as Json[]).map((a) => {
        expect(a.type).toBe("Scope");
        return /'([A-Za-z._]+)'\)\)\)\[0\]\.id\]$/.exec(String(a.id))?.[1];
      });
      const expected = [...new Set([...Object.values(GRAPH_SCOPES).flat(), "openid", "profile", "offline_access"])].sort();
      expect(names.sort()).toEqual(expected);
      expect(byType("Microsoft.Graph/servicePrincipals").some(([, r]) => r.existing && expand(r.properties.appId).includes(GRAPH_APP_ID))).toBe(true);
    });

    it("lists its own access_as_user scope among its permissions (second step, once its app id exists), so the admin consent link covers it too", () => {
      const [appKey] = one("Microsoft.Graph/applications");
      const [, step2] = registrationStep2();
      // The web app asks for <client id>/access_as_user (the GUID form a registration needs for a token for itself).
      expect(step2.properties.parameters.appId.value).toBe(`[reference('${appKey}').appId]`);
      const scopeId = resolveVars(resources[appKey]!.properties.api).oauth2PermissionScopes[0].id;
      expect(resolveVars(step2.properties.parameters.accessAsUserId.value)).toBe(scopeId);
      const inner = graphApplicationsIn(step2.properties.template)[0]!;
      const access = String(inner.properties.requiredResourceAccess);
      expect(access).toMatch(/^\[concat\(parameters\('registration'\)\.requiredResourceAccess, /); // Graph's permissions stay
      expect(access).toContain("createObject('resourceAppId', parameters('appId'), 'resourceAccess', createArray(createObject('id', parameters('accessAsUserId'), 'type', 'Scope')))");
      // ...and the admin consent link is for that same registration.
      expect(template.outputs.adminConsentUrl.value).toContain("/adminconsent?client_id={2}");
      expect(template.outputs.adminConsentUrl.value).toContain(`reference('${appKey}').appId`);
    });

    it("gives the managed identity a federated credential on the registration (no client secret)", () => {
      const [, fic] = one("Microsoft.Graph/applications/federatedIdentityCredentials");
      expect(fic.properties.audiences).toEqual(["api://AzureADTokenExchange"]);
      expect(fic.properties.issuer).toMatch(/tenant\(\)\.tenantId.*v2\.0|v2\.0.*tenant\(\)\.tenantId/);
      expect(fic.properties.subject).toMatch(/principalId/);
      const [, site] = one("Microsoft.Web/sites");
      expect(site.identity.type).toBe("UserAssigned");
    });

    it("creates the service principal and prepares Copilot single sign-on only with the add-on", () => {
      const [appKey, app] = one("Microsoft.Graph/applications");
      expect(one("Microsoft.Graph/servicePrincipals")[1].properties.appId).toBe(`[reference('${appKey}').appId]`);
      const preAuthorized = registrationStep2()[1].properties.parameters.preAuthorizedApplications; // compiled as one if(...) expression, {value: [...]}
      expect(deployed(preAuthorized, { copilotAddOn: true })).toEqual({ value: [{ appId: COPILOT_TOKEN_STORE, delegatedPermissionIds: [expect.any(String)] }] });
      expect(deployed(preAuthorized, { copilotAddOn: false })).toEqual({ value: [] });
      expect(deployed(app.properties.web.redirectUris, { copilotAddOn: true })).toEqual(["https://teams.microsoft.com/api/platform/v1.0/oAuthConsentRedirect"]);
      expect(deployed(app.properties.web.redirectUris, { copilotAddOn: false })).toEqual([]);
      expect(deployed(app.properties.identifierUris, { copilotSsoApplicationIdUri: "api://sso.example/x" })).toContain("api://sso.example/x");
    });

    it("pre-authorises Copilot's token store in a second step, once the scope exists: the first declaration has the scope only", () => {
      // Microsoft Graph refuses to pre-authorise a client for a scope created in the same request (0.x made two calls).
      const [appKey] = one("Microsoft.Graph/applications");
      const first = resources[appKey]!; // as compiled, variables unresolved
      expect(resolveVars(first.properties.api).oauth2PermissionScopes).toHaveLength(1);
      expect(resolveVars(first.properties.api)).not.toHaveProperty("preAuthorizedApplications");

      const [, step2] = registrationStep2();
      expect(step2.dependsOn).toEqual(expect.arrayContaining([appKey]));
      // The same registration (uniqueName), with every property the first step declared, exactly as declared there...
      expect(step2.properties.parameters.uniqueName.value).toBe(first.properties.uniqueName);
      const { uniqueName: _key, ...declared } = first.properties as Json; // eslint-disable-line @typescript-eslint/no-unused-vars
      expect(step2.properties.parameters.registration.value).toEqual(declared);
      // ...all of which the second declaration writes, plus the pre-authorisation.
      const inner = graphApplicationsIn(step2.properties.template);
      expect(inner).toHaveLength(1);
      expect(inner[0]!.properties.uniqueName).toBe("[parameters('uniqueName')]");
      expect(Object.keys(inner[0]!.properties).sort()).toEqual(Object.keys(first.properties).sort());
      expect(JSON.stringify(inner[0]!.properties.api)).toContain("preAuthorizedApplications");
    });
  });

  describe("outputs", () => {
    it("gives the app's address, the admin consent link, the Teams package and the Copilot next step", () => {
      const o = template.outputs as Record<string, Json>;
      expect(Object.keys(o)).toEqual(expect.arrayContaining(["appUrl", "adminConsentUrl", "teamsAppPackageUrl", "copilotNextStep"]));
      expect(o.adminConsentUrl!.value).toMatch(/adminconsent\?client_id=/);
      expect(o.teamsAppPackageUrl!.value).toMatch(/teams-app\.zip/);
      expect(deployed(o.copilotNextStep!.value, { copilotAddOn: true })).toBe("https://dev.teams.microsoft.com/tools");
      expect(deployed(o.copilotNextStep!.value, { copilotAddOn: false })).toBe("");
    });
  });

  describe("multi-tenant (the hosted service, work-wrapped-hosted)", () => {
    const hosted = { multiTenant: true, operatorName: "Example Operator", operatorContactUrl: "https://operator.example/contact" };
    const [, app] = one("Microsoft.Graph/applications");
    const o = template.outputs as Record<string, Json>;
    const s = settings();

    it("signs in work accounts from any organisation, and only its own when not multi-tenant", () => {
      expect(deployed(app.properties.signInAudience, hosted)).toBe("AzureADMultipleOrgs");
      expect(deployed(app.properties.signInAudience, {})).toBe("AzureADMyOrg");
      // The web app's authority (/config.json's tenantId) and the server's tenant.
      expect(deployed(s.WW_ENTRA_TENANT_ID, hosted)).toBe("organizations");
      expect(deployed(s.WW_ENTRA_TENANT_ID, {})).toBe(TEST_TENANT);
    });

    it("turns the Copilot add-on and server builds off, even when the add-on is asked for", () => {
      const asked = { ...hosted, copilotAddOn: true, copilotSsoApplicationIdUri: "api://sso.example/x", copilotAuthConfigId: "auth-config" };
      expect(deployed(s.WW_SERVER_BUILDS, asked)).toBe("off");
      expect(deployed(s.WW_COPILOT_ADDON, asked)).toBe("off");
      expect(deployed(s.WW_ENTRA_ALLOWED_CLIENT_APPS, asked)).toBe(TEST_APP_ID);
      expect(deployed(settingsModule().properties.parameters.appSettingsIfSet.value, asked)).toEqual({ WW_MCP_AUTH_CONFIG_ID: "" });
      expect(deployed(registrationStep2()[1].properties.parameters.preAuthorizedApplications, asked)).toEqual({ value: [] });
      expect(deployed(app.properties.identifierUris, asked)).not.toContain("api://sso.example/x");
      expect(deployed(s.WW_ENTRA_AUDIENCES, asked)).not.toContain("api://sso.example/x");
      expect(deployed(app.properties.web.redirectUris, asked)).not.toContain("https://teams.microsoft.com/api/platform/v1.0/oAuthConsentRedirect");
      expect(deployed(o.copilotNextStep!.value, asked)).toBe("");
      expect(deployed(o.copilotSsoRegistration!.value, asked)).toEqual({});
    });

    it("tells the server it is the hosted service and who runs it", () => {
      expect(deployed(s.WW_HOSTED, hosted)).toBe("on");
      expect(deployed(s.WW_HOSTED, {})).toBe("off");
      expect(deployed(s.WW_OPERATOR_NAME, hosted)).toBe("Example Operator");
      expect(deployed(s.WW_OPERATOR_CONTACT_URL, hosted)).toBe("https://operator.example/contact");
      expect(deployed(s.WW_ADD_TO_ORGANISATION_URL, hosted)).toBe(deployed(o.addToOrganisationUrl!.value, hosted));
      expect(deployed(s.WW_ADD_TO_ORGANISATION_URL, {})).toBe("");
    });

    it("gives the add-to-your-organisation link: admin consent at /organizations/ for exactly the web app's Graph scopes, back to the app", () => {
      const link = new URL(String(deployed(o.addToOrganisationUrl!.value, hosted)));
      expect(`${link.origin}${link.pathname}`).toBe("https://login.microsoftonline.com/organizations/v2.0/adminconsent");
      expect(link.searchParams.get("client_id")).toBe(TEST_APP_ID);
      // The delegated scopes the web app asks for (packages/graph's GRAPH_SCOPES, and MSAL's sign-in scopes): no more, no fewer.
      const scopes = link.searchParams.get("scope")!.split(" ");
      const expected = [...new Set(Object.values(GRAPH_SCOPES).flat())].map((x) => `https://graph.microsoft.com/${x}`).concat(["openid", "profile", "offline_access"]);
      expect([...scopes].sort()).toEqual(expected.sort());
      expect(scopes).toHaveLength(new Set(scopes).size);
      // Entra sends the admin back to a redirect URI registered on the app (a URI can't hold a #fragment); the server forwards it to #/added.
      expect(link.searchParams.get("redirect_uri")).toBe(`https://${TEST_HOST}/added`);
      expect(deployed(app.properties.web.redirectUris, hosted)).toEqual([`https://${TEST_HOST}/added`]);
      expect(deployed(o.addToOrganisationUrl!.value, {})).toBe("");
    });

    it("gives the server no way to act for anyone when multi-tenant: no federated credential, no managed identity client id", () => {
      const ficKey = Object.keys(resources).find((k) => String(resources[k]!.type).startsWith("Microsoft.Graph/applications/federatedIdentityCredentials@"))!;
      expect(deployed(resources[ficKey]!.condition ?? true, hosted)).toBe(false);
      expect(deployed(resources[ficKey]!.condition ?? true, {})).toBe(true);
      expect(deployed(s.WW_MANAGED_IDENTITY_CLIENT_ID, hosted)).toBe("");
      expect(deployed(s.WW_MANAGED_IDENTITY_CLIENT_ID, {})).toBe(TEST_MI_CLIENT_ID);
    });

    it("leaves an organisation's own deployment as it was", () => {
      for (const copilotAddOn of [false, true]) {
        const own = { copilotAddOn, copilotSsoApplicationIdUri: "api://sso.example/x", copilotAuthConfigId: "auth-config" };
        expect(deployed(app.properties.signInAudience, own)).toBe("AzureADMyOrg");
        expect(deployed(s.WW_ENTRA_TENANT_ID, own)).toBe(TEST_TENANT);
        expect(deployed(s.WW_SERVER_BUILDS, own)).toBe(copilotAddOn ? "on" : "off");
        expect(deployed(s.WW_ENTRA_ALLOWED_CLIENT_APPS, own)).toBe(copilotAddOn ? `${TEST_APP_ID},${COPILOT_TOKEN_STORE}` : TEST_APP_ID);
        expect(deployed(s.WW_ENTRA_AUDIENCES, own)).toContain("api://sso.example/x");
        expect(deployed(app.properties.identifierUris, own)).toContain("api://sso.example/x");
        expect(deployed(settingsModule().properties.parameters.appSettingsIfSet.value, own)).toEqual({ WW_MCP_AUTH_CONFIG_ID: "auth-config" });
        expect(deployed(s.WW_MANAGED_IDENTITY_CLIENT_ID, own)).toBe(TEST_MI_CLIENT_ID);
        expect(deployed(s.WW_HOSTED, own)).toBe("off");
      }
      expect(deployed(o.adminConsentUrl!.value, {})).toBe(`https://login.microsoftonline.com/${TEST_TENANT}/adminconsent?client_id=${TEST_APP_ID}`);
    });
  });
});

// ------------------------------------------------------------------------------------------------
// The portal wizard (infra/createUiDefinition.json)

const ui = JSON.parse(readFileSync(new URL("./createUiDefinition.json", import.meta.url), "utf8")) as Json;

type Value = string | number | boolean | null | Value[] | { [k: string]: Value };
interface UiState {
  basics: Record<string, Value>;
  steps: Record<string, Record<string, Value>>;
  location: string;
  /** Template parameters (main.json's own expressions); unset ones take their defaults. */
  parameters?: Record<string, Value>;
}

// What reference(), tenant() and environment() stand for when a test evaluates the template's own expressions.
const TEST_TENANT = "aaaaaaaa-0000-0000-0000-00000000000a";
const TEST_APP_ID = "bbbbbbbb-0000-0000-0000-00000000000b";
const TEST_MI_CLIENT_ID = "cccccccc-0000-0000-0000-00000000000c";
const TEST_HOST = "workwrapped-abc123.azurewebsites.net";

/** Evaluates every expression in a template value (deeply), as deployed with these parameters. */
function deployed(value: unknown, parameters: Record<string, Value>): Value {
  const state: UiState = { basics: {}, steps: {}, location: "northeurope", parameters };
  const deep = (v: unknown): Value => {
    if (typeof v === "string") return evaluate(v, state);
    if (Array.isArray(v)) return v.map(deep);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)]));
    return v as Value;
  };
  return deep(value);
}

/**
 * A small evaluator for the createUiDefinition expressions the wizard uses (ARM syntax): string and
 * number literals, function calls, property access. Unknown functions fail the test.
 */
function evaluate(expression: Value, state: UiState): Value {
  if (typeof expression !== "string" || !/^\[[\s\S]*\]$/.test(expression) || expression.startsWith("[[")) return expression;
  const src = expression.slice(1, -1);
  let i = 0;
  const ws = () => {
    while (/\s/.test(src[i] ?? "")) i++;
  };
  const fns: Record<string, (...a: Value[]) => Value> = {
    if: (c, a, b) => (c ? a! : b!),
    equals: (a, b) => a === b,
    not: (a) => !a,
    and: (...a) => a.every(Boolean),
    or: (...a) => a.some(Boolean),
    less: (a, b) => (a as number) < (b as number),
    lessOrEquals: (a, b) => (a as number) <= (b as number),
    greater: (a, b) => (a as number) > (b as number),
    greaterOrEquals: (a, b) => (a as number) >= (b as number),
    empty: (a) => a === null || a === undefined || a === "" || (Array.isArray(a) && a.length === 0),
    concat: (...a) => (a.some(Array.isArray) ? a.flatMap((x) => (Array.isArray(x) ? x : [x])) : a.map((x) => String(x)).join("")),
    string: (a) => String(a),
    steps: (n) => state.steps[n as string] ?? null,
    basics: (n) => state.basics[n as string] ?? null,
    location: () => state.location,
    // The template's own functions (main.json), for deployed(); deployment-time values are the TEST_* stand-ins.
    parameters: (n) => {
      const given = state.parameters ?? {};
      return (n as string) in given ? given[n as string]! : deployed((template.parameters as Json)[n as string]?.defaultValue ?? null, given);
    },
    variables: (n) => deployed((template.variables as Json)[n as string] ?? null, state.parameters ?? {}),
    reference: () => ({
      appId: TEST_APP_ID,
      clientId: TEST_MI_CLIENT_ID,
      principalId: "principal",
      defaultHostName: TEST_HOST,
      customDomainVerificationId: "verification",
      primaryEndpoints: { table: "https://st.table.core.windows.net/" },
    }),
    tenant: () => ({ tenantId: TEST_TENANT }),
    environment: () => ({ authentication: { loginEndpoint: "https://login.microsoftonline.com/" } }),
    resourceGroup: () => ({ id: "/subscriptions/s/resourceGroups/rg", location: "northeurope" }),
    format: (f, ...a) => String(f).replace(/\{(\d+)\}/g, (_, i: string) => String(a[Number(i)])),
    uriComponent: (x) => encodeURIComponent(String(x)),
    join: (a, sep) => (a as Value[]).join(String(sep)),
    createArray: (...a) => a,
    createObject: (...a) => Object.fromEntries(a.flatMap((x, i) => (i % 2 === 0 ? [[String(x), a[i + 1]!]] : []))),
    true: () => true,
    false: () => false,
    guid: (...a) => `guid(${a.join(",")})`,
    uniqueString: (...a) => `u${a.join("").length}`,
    take: (x, n) => String(x).slice(0, n as number),
    replace: (x, a, b) => String(x).split(String(a)).join(String(b)),
  };
  function primary(): Value {
    ws();
    const c = src[i]!;
    if (c === "'") {
      let s = "";
      i++;
      for (;;) {
        if (src[i] === "'" && src[i + 1] === "'") {
          s += "'";
          i += 2;
        } else if (src[i] === "'") {
          i++;
          break;
        } else if (i >= src.length) throw new Error(`unterminated string in ${expression}`);
        else s += src[i++];
      }
      return s;
    }
    if (/[-\d]/.test(c)) {
      const m = /^-?\d+(\.\d+)?/.exec(src.slice(i))!;
      i += m[0].length;
      return Number(m[0]);
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (!m) throw new Error(`unexpected '${c}' at ${i} in ${expression}`);
    i += m[0].length;
    ws();
    if (src[i] !== "(") throw new Error(`bare identifier ${m[0]} in ${expression}`);
    i++;
    const args: Value[] = [];
    ws();
    if (src[i] === ")") i++;
    else
      for (;;) {
        args.push(expr());
        ws();
        if (src[i] === ",") i++;
        else if (src[i] === ")") {
          i++;
          break;
        } else throw new Error(`expected , or ) at ${i} in ${expression}`);
      }
    const fn = fns[m[0]];
    if (!fn) throw new Error(`function ${m[0]} is not supported by the test evaluator`);
    return fn(...args);
  }
  function expr(): Value {
    let v = primary();
    for (;;) {
      ws();
      if (src[i] === ".") {
        i++;
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
        i += m[0].length;
        v = v && typeof v === "object" && !Array.isArray(v) ? ((v as Record<string, Value>)[m[0]] ?? null) : null;
      } else if (src[i] === "[") {
        i++;
        const key = expr();
        ws();
        if (src[i] !== "]") throw new Error(`expected ] at ${i} in ${expression}`);
        i++;
        v = v && typeof v === "object" ? ((v as Record<string, Value>)[String(key)] ?? null) : null;
      } else return v;
    }
  }
  const out = expr();
  ws();
  if (i !== src.length) throw new Error(`trailing input at ${i} in ${expression}`);
  return out;
}

/** Every element of the wizard, by step, with nested sections flattened. */
function elementsOf(list: Json[] | undefined): Json[] {
  return (list ?? []).flatMap((e) => [e, ...elementsOf(e.elements)]);
}
const steps = (ui.parameters.steps ?? []) as Json[];
const step = (name: string) => steps.find((s) => s.name === name)!;
const element = (stepName: string, name: string) => elementsOf(step(stepName).elements).find((e) => e.name === name)!;

/** The wizard as someone leaves it after answering the organisation step and accepting the recommendation. */
function answered(headcount: number, opts: { copilot?: boolean; tierOverride?: string; customDomain?: string } = {}): UiState {
  const state: UiState = {
    basics: { name: "workwrapped" },
    steps: { organisation: { headcount, copilotAddOn: opts.copilot ?? false, copilotSso: { ssoApplicationIdUri: "", authConfigId: "" } }, size: {} },
    location: "northeurope",
  };
  const tier = element("size", "tier");
  const label = evaluate(tier.defaultValue, state);
  const chosen = (tier.constraints.allowedValues as Json[]).find((v) => v.label === label);
  state.steps.size = { tier: opts.tierOverride ?? (chosen ? chosen.value : null), customDomain: opts.customDomain ?? "" };
  return state;
}

describe("infra/createUiDefinition.json (the Deploy to Azure wizard)", () => {
  it("is a step-by-step wizard: basics, your organisation, size, then review", () => {
    expect(ui.handler).toBe("Microsoft.Azure.CreateUIDef");
    expect(ui.parameters.config.isWizard).toBe(true);
    expect(ui.parameters.config.basics).toBeTruthy();
    expect(steps.map((s) => s.name)).toEqual(["organisation", "size"]);
  });

  it("asks for a headcount from 1 to 100,000 and whether to add Copilot", () => {
    const slider = element("organisation", "headcount");
    expect(slider.type).toBe("Microsoft.Common.Slider");
    expect([slider.min, slider.max]).toEqual([1, 100000]);
    expect(element("organisation", "copilotAddOn").type).toBe("Microsoft.Common.CheckBox");
  });

  it("maps every output to a template parameter, and covers the ones that matter", () => {
    const params = Object.keys(template.parameters);
    const outputs = Object.keys(ui.parameters.outputs);
    for (const key of outputs) expect(params, key).toContain(key);
    expect(outputs).toEqual(expect.arrayContaining(["name", "location", "tier", "copilotAddOn", "customDomain"]));
    for (const [key, def] of Object.entries(template.parameters as Record<string, Json>)) {
      if (!("defaultValue" in def)) expect(outputs, key).toContain(key);
    }
  });

  it("recommends free up to 100 people, team up to 2,000 and organisation above", () => {
    const tierFor = (n: number) => evaluate(ui.parameters.outputs.tier, answered(n));
    expect([1, 100, 101, 2000, 2001, 100000].map(tierFor)).toEqual(["free", "free", "team", "team", "organisation", "organisation"]);
    const info = element("size", "recommendation");
    expect(String(evaluate(info.options.text, answered(150)))).toMatch(/150.*Team|Team.*150/);
  });

  it("gives valid template values for every headcount from 1 to 100,000", () => {
    const allowed = template.parameters.tier.allowedValues as string[];
    for (let n = 1; n <= 100000; n++) {
      const state = answered(n);
      const out = Object.fromEntries(Object.entries(ui.parameters.outputs as Record<string, Value>).map(([k, v]) => [k, evaluate(v, state)]));
      if (!allowed.includes(out.tier as string)) throw new Error(`headcount ${n}: tier ${String(out.tier)}`);
      if (typeof out.copilotAddOn !== "boolean" || typeof out.name !== "string" || out.location !== "northeurope") throw new Error(`headcount ${n}: ${JSON.stringify(out)}`);
    }
  });

  it("lets the admin override the tier, with every template tier on offer", () => {
    const dropdown = element("size", "tier");
    expect(dropdown.type).toBe("Microsoft.Common.DropDown");
    expect((dropdown.constraints.allowedValues as Json[]).map((v) => v.value)).toEqual(template.parameters.tier.allowedValues);
    expect(evaluate(ui.parameters.outputs.tier, answered(5, { tierOverride: "organisation" }))).toBe("organisation");
  });

  it("shows monthly estimates in USD with a link to the pricing calculator, and says Free never bills", () => {
    const costs = element("size", "costs");
    expect(costs.type).toBe("Microsoft.Common.InfoBox");
    expect(costs.options.text).toMatch(/Free.*\$0/);
    expect(costs.options.text).toMatch(/Team.*\$1[0-9]/);
    expect(costs.options.text).toMatch(/Organisation.*\$[5-6][0-9].*\$1[5-9][0-9]/);
    expect(costs.options.uri).toMatch(/^https:\/\/azure\.microsoft\.com\/.*pricing\/calculator/);
    const free = element("size", "freeNote");
    expect(free.options.text).toMatch(/pauses/i);
    expect(free.options.text).toMatch(/never bills|never charged|no bill/i);
    expect(JSON.stringify(element("size", "domainNote"))).toMatch(/Team or above/);
  });

  it("only passes a custom domain on Team and above", () => {
    expect(evaluate(ui.parameters.outputs.customDomain, answered(5, { customDomain: "wrapped.contoso.example" }))).toBe("");
    expect(evaluate(ui.parameters.outputs.customDomain, answered(500, { customDomain: "wrapped.contoso.example" }))).toBe("wrapped.contoso.example");
  });

  it("refers only to elements that exist", () => {
    const refs = [...JSON.stringify(ui).matchAll(/steps\('([a-zA-Z]+)'\)((?:\.[a-zA-Z]+)+)/g)];
    expect(refs.length).toBeGreaterThan(0);
    for (const [whole, stepName, path] of refs) {
      const names = path!.slice(1).split(".");
      let list = step(stepName!)?.elements as Json[] | undefined;
      for (const n of names) {
        const found = list?.find((e) => e.name === n);
        expect(found, whole).toBeTruthy();
        list = found!.elements;
      }
    }
  });
});

// ------------------------------------------------------------------------------------------------
// The Azure portal template (infra/portal.json, from `az bicep build --file infra/portal.bicep`)

const portalTemplate = JSON.parse(readFileSync(new URL("./portal.json", import.meta.url), "utf8")) as Json;
const portalResourceList = (Array.isArray(portalTemplate.resources) ? portalTemplate.resources : Object.values(portalTemplate.resources ?? {})) as Json[];
const portalByType = (type: string) => portalResourceList.find((r) => r.type === type)!;

describe("infra/portal.json (Azure portal Deploy to Azure template)", () => {
  it("declares zero Microsoft Graph resources or extensions so Azure portal deployments never hit Authorization_RequestDenied", () => {
    expect(portalTemplate.imports).toBeUndefined();
    expect(portalTemplate.extensions).toBeUndefined();
    expect(JSON.stringify(portalTemplate)).not.toMatch(/Microsoft\.Graph|MicrosoftGraph/);
  });

  it("accepts every output of infra/createUiDefinition.json as a parameter", () => {
    const portalParams = Object.keys(portalTemplate.parameters ?? {});
    for (const key of Object.keys(ui.parameters.outputs)) expect(portalParams, key).toContain(key);
    expect(portalTemplate.parameters.packageUrl.defaultValue).toBe(template.parameters.packageUrl.defaultValue);
  });

  it("uses the exact same Azure resource names and tier SKUs as infra/main.json so nextStepCommand updates in place", () => {
    expect(portalTemplate.variables.tiers).toEqual(template.variables.tiers);
    for (const [key, type] of [
      ["identity", "Microsoft.ManagedIdentity/userAssignedIdentities"],
      ["plan", "Microsoft.Web/serverfarms"],
      ["site", "Microsoft.Web/sites"],
      ["storage", "Microsoft.Storage/storageAccounts"],
      ["autoscale", "Microsoft.Insights/autoscalesettings"],
    ] as const) {
      expect(portalByType(type)?.name, key).toBe(resources[key]?.name);
    }
  });

  it("merges app settings without overwriting Entra client id or audiences configured by nextStepCommand", () => {
    const mod = portalResourceList.find((r) => r.type === "Microsoft.Resources/deployments" && r.properties?.parameters?.appSettings)!;
    const s = mod.properties.parameters.appSettings.value as Record<string, unknown>;
    expect(s.WEBSITE_RUN_FROM_PACKAGE).toBe("[parameters('packageUrl')]");
    for (const preserved of ["WW_ENTRA_CLIENT_ID", "WW_WEB_CLIENT_ID", "WW_ENTRA_AUDIENCES", "WW_ENTRA_ALLOWED_CLIENT_APPS"]) {
      expect(Object.keys(s), preserved).not.toContain(preserved);
    }
  });

  it("outputs a nextStepCommand that runs the release's deploy/install.ps1 for this resource group, name and subscription", () => {
    const next = String(portalTemplate.outputs?.nextStepCommand?.value ?? "");
    expect(next).toContain("installScriptUrl");
    expect(next).toContain("resourceGroup().name");
    expect(next).toContain("parameters('name')");
    expect(next).toContain("subscription().subscriptionId");
    expect(next).toContain("-Yes");
    expect(String(portalTemplate.variables?.installScriptUrl ?? "")).toMatch(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\/deploy\/install\.ps1$/);
  });
});
