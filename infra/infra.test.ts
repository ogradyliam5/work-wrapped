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
      expect(Object.keys(p).sort()).toEqual(["copilotAddOn", "copilotAuthConfigId", "copilotSsoApplicationIdUri", "customDomain", "location", "name", "packageUrl", "tier"]);
      expect(p.name).toMatchObject({ type: "string", defaultValue: "workwrapped", minLength: 3, maxLength: 20 });
      expect(p.location).toMatchObject({ type: "string", defaultValue: "[resourceGroup().location]" });
      expect(p.tier).toMatchObject({ type: "string", defaultValue: "free", allowedValues: ["free", "team", "organisation"] });
      expect(p.copilotAddOn).toMatchObject({ type: "bool", defaultValue: false });
      expect(p.customDomain).toMatchObject({ type: "string", defaultValue: "" });
      expect(p.copilotSsoApplicationIdUri).toMatchObject({ type: "string", defaultValue: "" });
      expect(p.copilotAuthConfigId).toMatchObject({ type: "string", defaultValue: "" });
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
      expect(s.WW_SERVER_BUILDS).toBe("[if(parameters('copilotAddOn'), 'on', 'off')]");
      expect(s.WW_COPILOT_ADDON).toBe("[if(parameters('copilotAddOn'), 'on', 'off')]");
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
      expect(app.properties.signInAudience).toBe("AzureADMyOrg");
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
      const preAuthorized = registrationStep2()[1].properties.parameters.preAuthorizedApplications; // compiled as one if(...) expression
      expect(expand(preAuthorized)).toContain(COPILOT_TOKEN_STORE);
      expect(JSON.stringify(preAuthorized)).toContain("parameters('copilotAddOn')");
      expect(JSON.stringify(app.properties.web.redirectUris)).toContain("oAuthConsentRedirect");
      expect(JSON.stringify(app.properties.identifierUris)).toContain("copilotSsoApplicationIdUri");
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
      expect(o.copilotNextStep!.value).toMatch(/parameters\('copilotAddOn'\)/);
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
    concat: (...a) => a.map((x) => String(x)).join(""),
    string: (a) => String(a),
    steps: (n) => state.steps[n as string] ?? null,
    basics: (n) => state.basics[n as string] ?? null,
    location: () => state.location,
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
