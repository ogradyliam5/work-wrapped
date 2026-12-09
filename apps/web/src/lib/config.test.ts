import { beforeEach, describe, expect, it } from "vitest";
import { applyRuntimeConfig, config, signInAvailable } from "./config";

const original = { ...config };

describe("runtime config (config.json written at deployment)", () => {
  beforeEach(() => Object.assign(config, original));

  it("switches sign-in on for the tenant it names", () => {
    applyRuntimeConfig({ clientId: " 11111111-2222-3333-4444-555555555555 ", tenantId: "contoso.onmicrosoft.com" });
    expect(config.clientId).toBe("11111111-2222-3333-4444-555555555555");
    expect(config.tenantId).toBe("contoso.onmicrosoft.com");
    expect(signInAvailable()).toBe(true);
  });

  it("accepts only an https MCP origin and trims trailing slashes", () => {
    applyRuntimeConfig({ mcpOrigin: "https://ww-mcp.contoso.com///", apiScope: "api://abc/access_as_user" });
    expect(config.mcpOrigin).toBe("https://ww-mcp.contoso.com");
    expect(config.apiScope).toBe("api://abc/access_as_user");
    applyRuntimeConfig({ mcpOrigin: "http://insecure.example" });
    expect(config.mcpOrigin).toBe("https://ww-mcp.contoso.com");
  });

  it("ignores junk and keeps build-time values", () => {
    for (const junk of [null, "x", 42, [], { clientId: 7, tenantId: "" }]) applyRuntimeConfig(junk);
    expect(config).toEqual(original);
  });
});

describe("runtime config of the hosted service (work-wrapped-hosted)", () => {
  beforeEach(() => Object.assign(config, original));

  it("is not hosted, and names nobody, unless /config.json says so", () => {
    expect(config.hosted).toBe(false);
    expect(config.operatorName).toBe("");
    expect(config.operatorContactUrl).toBe("");
    expect(config.addToOrganisationUrl).toBe("");
  });

  it("takes hosted, the operator and the add-to-your-organisation link", () => {
    applyRuntimeConfig({
      hosted: true,
      operatorName: " Example Operator ",
      operatorContactUrl: "https://operator.example/contact",
      addToOrganisationUrl: "https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=x",
    });
    expect(config.hosted).toBe(true);
    expect(config.operatorName).toBe("Example Operator");
    expect(config.operatorContactUrl).toBe("https://operator.example/contact");
    expect(config.addToOrganisationUrl).toBe("https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=x");
  });

  it("accepts only https links and a real true", () => {
    applyRuntimeConfig({ hosted: "true", operatorContactUrl: "javascript:alert(1)", addToOrganisationUrl: "http://login.example/adminconsent" });
    expect(config.hosted).toBe(false);
    expect(config.operatorContactUrl).toBe("");
    expect(config.addToOrganisationUrl).toBe("");
  });
});
