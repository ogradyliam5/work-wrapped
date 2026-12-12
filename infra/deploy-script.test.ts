import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** deploy/deploy.ps1 and deploy/install.ps1: the Azure Cloud Shell deployment path. */
const path = fileURLToPath(new URL("../deploy/deploy.ps1", import.meta.url));
const installerPath = fileURLToPath(new URL("../deploy/install.ps1", import.meta.url));
const infraDir = fileURLToPath(new URL(".", import.meta.url));
const script = readFileSync(path, "utf8");
const installerScript = readFileSync(installerPath, "utf8");
const hasPwsh = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" }).status === 0;
const code = script.replace(/<#[\s\S]*?#>/g, "").split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");
const installerCode = installerScript.replace(/<#[\s\S]*?#>/g, "").split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");

/**
 * Runs one of a script's functions on its own: pwsh parses the script, defines only that function
 * (nothing else in the script runs, so no az or network call is made) and evaluates `body`, which prints JSON.
 */
function runFunction(name: string, body: string, env: Record<string, string> = {}, scriptPath = path): unknown {
  const ps = [
    "Set-StrictMode -Version Latest",
    "$ErrorActionPreference = 'Stop'",
    "$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:WW_SCRIPT, [ref]$null, [ref]$null)",
    "$fn = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $env:WW_FUNCTION }, $true)",
    "if (-not $fn) { throw \"script has no function $($env:WW_FUNCTION)\" }",
    ". ([scriptblock]::Create($fn.Extent.Text))",
    body,
  ].join("\n");
  const out = execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", ps], { env: { ...process.env, WW_SCRIPT: scriptPath, WW_FUNCTION: name, ...env }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(out);
}

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

describe("deploy/deploy.ps1", () => {
  it.skipIf(!hasPwsh)("parses with PowerShell", () => {
    const check = "$t = $null; $e = $null; [System.Management.Automation.Language.Parser]::ParseFile($env:WW_SCRIPT, [ref]$t, [ref]$e) | Out-Null; if ($e) { $e | ForEach-Object { $_.ToString() }; exit 1 }";
    expect(() => execFileSync("pwsh", ["-NoProfile", "-Command", check], { env: { ...process.env, WW_SCRIPT: path }, stdio: "pipe" })).not.toThrow();
  });

  it("takes the tier, the Copilot add-on, name, location, resource group, release tag and -WhatIf", () => {
    expect(script).toMatch(/\[CmdletBinding\(SupportsShouldProcess\)\]/);
    expect(script).toMatch(/\[ValidateSet\("free", "team", "organisation"\)\]\s*\[string\] \$Tier = "free"/);
    for (const p of ["[switch] $CopilotAddOn", "[string] $Name", "[string] $Location", "[string] $ResourceGroup", "[string] $ReleaseTag"]) expect(script).toContain(p);
  });

  it("deploys infra/main.bicep with az deployment group create, passing the tier and the add-on", () => {
    expect(script).toContain('Join-Path $RepoRoot "infra/main.bicep"');
    expect(code).toMatch(/az deployment group create [^\n]*--template-file \$Template/);
    expect(code).toContain('"tier=$Tier"');
    expect(code).toMatch(/"copilotAddOn=\$\(/);
  });

  it("no longer uploads a Static Web App, patches the CSP or config.json, handles client secrets or Copilot Studio", () => {
    for (const gone of [/staticwebapp deploy|static-web-apps-cli|swa deploy/i, /connect-src/, /config\.json.*Set-Content|Set-Content.*config\.json/, /oboClientSecret|ClientSecret|credential reset|linkSecret/i, /register-entra-apps/, /\bpac\b|CopilotStudio/]) {
      expect(code, String(gone)).not.toMatch(gone);
    }
  });

  it("never deletes an app registration: old ones are only named, with the command for the admin", () => {
    const lines = code.split("\n").filter((l) => /az ad app delete/.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l.trim()).toMatch(/^.*Write-Hint "/);
    expect(code).not.toMatch(/&\s*az ad (app|sp) (delete|create|update)/);
  });

  describe("a redeployment keeps what the admin didn't pass", () => {
    const defaults = { Tier: "free", Location: "westeurope", CopilotAddOn: false, CustomDomain: "", CopilotSsoApplicationIdUri: "", CopilotAuthConfigId: "" };
    /** properties.parameters of the last deployment of this template, as az deployment group show returns it. */
    const lastDeployment = {
      name: { type: "String", value: "workwrapped" },
      location: { type: "String", value: "uksouth" },
      tier: { type: "String", value: "team" },
      copilotAddOn: { type: "Bool", value: true },
      packageUrl: { type: "String", value: "https://github.com/o/r/releases/download/v1.0.0/workwrapped-app.zip" },
      customDomain: { type: "String", value: "wrapped.contoso.example" },
      copilotSsoApplicationIdUri: { type: "String", value: "api://auth-1111/workwrapped" },
      copilotAuthConfigId: { type: "String", value: "T_1111" },
    };
    interface Case {
      passed: Record<string, unknown>;
      previous: unknown;
      groupLocation: string;
    }
    interface Resolved {
      values: Record<string, unknown>;
      carried: { Name: string; Value: unknown; From: string }[];
    }
    /** Resolve-DeploymentValues for each case: the script's defaults, overridden by what was "passed". */
    function resolve(...cases: Case[]): Resolved[] {
      const body = [
        "$results = foreach ($c in @($env:WW_CASES | ConvertFrom-Json)) {",
        "  $current = [ordered]@{}",
        "  foreach ($p in $c.current.PSObject.Properties) { $current[$p.Name] = $p.Value }",
        "  $r = Resolve-DeploymentValues -Current $current -Passed @($c.passed) -Previous $c.previous -GroupLocation $c.groupLocation",
        "  [pscustomobject]@{ values = $r.Values; carried = @($r.Carried) }",
        "}",
        "ConvertTo-Json -Compress -Depth 6 -InputObject @($results)",
      ].join("\n");
      const input = cases.map((c) => ({ current: { ...defaults, ...c.passed }, passed: Object.keys(c.passed), previous: c.previous, groupLocation: c.groupLocation }));
      return runFunction("Resolve-DeploymentValues", body, { WW_CASES: JSON.stringify(input) }) as Resolved[];
    }

    it.skipIf(!hasPwsh)("a tier change keeps the region, custom domain, Copilot add-on and its single sign-on values from the last deployment", () => {
      const [r] = resolve({ passed: { Tier: "organisation" }, previous: lastDeployment, groupLocation: "uksouth" });
      expect(r!.values).toEqual({
        Tier: "organisation",
        Location: "uksouth",
        CopilotAddOn: true,
        CustomDomain: "wrapped.contoso.example",
        CopilotSsoApplicationIdUri: "api://auth-1111/workwrapped",
        CopilotAuthConfigId: "T_1111",
      });
      // Each value carried over is named, so the script can print it.
      expect(r!.carried.map((c) => c.Name).sort()).toEqual(["CopilotAddOn", "CopilotAuthConfigId", "CopilotSsoApplicationIdUri", "CustomDomain", "Location"]);
      expect(r!.carried.find((c) => c.Name === "CustomDomain")).toMatchObject({ Value: "wrapped.contoso.example" });
    });

    it.skipIf(!hasPwsh)("with nothing passed, keeps the tier too; what the admin passes always wins, including -CopilotAddOn:$false and an empty -CustomDomain", () => {
      const [same, changed] = resolve(
        { passed: {}, previous: lastDeployment, groupLocation: "uksouth" },
        { passed: { Location: "uksouth", CopilotAddOn: false, CustomDomain: "" }, previous: lastDeployment, groupLocation: "uksouth" },
      );
      expect(same!.values.Tier).toBe("team");
      expect(changed!.values).toMatchObject({ Tier: "team", CopilotAddOn: false, CustomDomain: "", CopilotSsoApplicationIdUri: "api://auth-1111/workwrapped" });
      expect(changed!.carried.map((c) => c.Name)).not.toContain("CopilotAddOn");
      expect(changed!.carried.map((c) => c.Name)).not.toContain("CustomDomain");
    });

    it.skipIf(!hasPwsh)("takes the region from the existing resource group when there is no earlier deployment of this template", () => {
      const [rgOnly, fresh, zeroX] = resolve(
        { passed: {}, previous: null, groupLocation: "northeurope" },
        { passed: {}, previous: null, groupLocation: "" },
        // A 0.x deployment had the same name but other parameters; its old single sign-on URI belongs to the old registration.
        { passed: {}, previous: { name: { value: "workwrapped" }, location: { value: "swedencentral" }, sku: { value: "B1" }, copilotSsoApplicationIdUri: { value: "api://auth-old/x" } }, groupLocation: "northeurope" },
      );
      expect(rgOnly!.values).toEqual({ ...defaults, Location: "northeurope" });
      expect(rgOnly!.carried).toEqual([expect.objectContaining({ Name: "Location", Value: "northeurope" })]);
      expect(fresh!.values).toEqual(defaults);
      expect(fresh!.carried).toEqual([]);
      expect(zeroX!.values).toEqual({ ...defaults, Location: "northeurope" });
    });

    it("reads the last deployment and the resource group's region, applies the result to every template value and prints what it kept", () => {
      expect(code).toMatch(/deployment group show -g \$ResourceGroup -n \$DeploymentName --query properties\.parameters/);
      expect(code).toMatch(/"group", "show", "-n", \$ResourceGroup, "--query", "location"/);
      expect(code).toMatch(/Resolve-DeploymentValues -Current [^\n]*-Passed @\(\$PSBoundParameters\.Keys\) -Previous \$previous -GroupLocation \$groupLocation/);
      for (const v of ["Tier", "Location", "CopilotAddOn", "CustomDomain", "CopilotSsoApplicationIdUri", "CopilotAuthConfigId"]) {
        expect(code, v).toMatch(new RegExp(`\\$${v} = [^\\n]*\\$resolved\\.Values\\.${v}\\b`));
      }
      // Resolved before the plan is shown and before the parameters are built.
      const resolvedAt = code.indexOf("$resolved = Resolve-DeploymentValues");
      expect(resolvedAt).toBeGreaterThan(0);
      expect(resolvedAt).toBeLessThan(code.indexOf('Write-Step "Plan"'));
      expect(code.slice(code.indexOf('Write-Step "Plan"'), code.indexOf("Proceed?"))).toMatch(/\$resolved\.Carried/);
    });
  });

  describe("upgrading from 0.x", () => {
    it.skipIf(!hasPwsh)("recognises the 0.x server app (<name>-mcp-<6 characters>) among the group's apps, and nothing else", () => {
      const names = ["workwrapped-mcp-a1b2c3", "workwrapped-k3x9q2", "workwrapped-mcp-a1b2c3-staging", "other-mcp-a1b2c3", "workwrapped-mcpabc123", "Workwrapped-mcp-zz99yy"];
      const found = runFunction("Select-LegacyServerApp", "ConvertTo-Json -Compress -InputObject @(Select-LegacyServerApp -Name 'workwrapped' -SiteName ($env:WW_NAMES -split ','))", { WW_NAMES: names.join(",") });
      expect(found).toEqual(["workwrapped-mcp-a1b2c3"]);
      const none = runFunction("Select-LegacyServerApp", "ConvertTo-Json -Compress -InputObject @(Select-LegacyServerApp -Name 'contoso' -SiteName @('contoso-a1b2c3'))");
      expect(none).toEqual([]);
    });

    it("looks for that app in the resource group and warns, with the exact delete command, that it still runs on the plan with the old client secret", () => {
      expect(code).toMatch(/"webapp", "list", "-g", \$ResourceGroup/);
      expect(code).toMatch(/Select-LegacyServerApp -Name \$Name/);
      const hints = code.split("\n").filter((l) => /Write-Hint "/.test(l)).join("\n");
      expect(hints).toMatch(/WW_ENTRA_CLIENT_SECRET/);
      expect(hints).toMatch(/asp-\$Name/);
      expect(hints).toMatch(/az webapp delete -g \$ResourceGroup -n \$/);
    });

    it("never deletes an App Service app itself: the delete command is only printed", () => {
      const lines = code.split("\n").filter((l) => /webapp"?,? "?delete/.test(l));
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) expect(l.trim()).toMatch(/^.*Write-Hint "/);
      expect(code).not.toMatch(/&\s*az webapp delete|"webapp", "delete"/);
    });
  });

  it("prints the admin consent link before anything else", () => {
    const tail = code.slice(code.indexOf("WorkWrapped is deployed."));
    const consent = tail.indexOf("adminConsentUrl");
    expect(consent).toBeGreaterThan(0);
    expect(consent).toBeLessThan(tail.indexOf("$appUrl/"));
    expect(consent).toBeLessThan(tail.indexOf("teamsAppPackageUrl"));
  });

  describe("Azure Cloud Shell's automatic sign-in (Microsoft Graph refuses it for app registrations)", () => {
    const run = (account: string) => runFunction("Test-CloudShellAutoSignIn", `$a = $env:WW_ACCOUNT | ConvertFrom-Json; Test-CloudShellAutoSignIn -Account $a | ConvertTo-Json`, { WW_ACCOUNT: account });

    it.skipIf(!hasPwsh)("recognises the account Cloud Shell signs in by itself, and nothing else", () => {
      expect(run(JSON.stringify({ tenantId: "t", user: { cloudShellID: true, name: "admin@contoso.com", type: "user" } }))).toBe(true);
      expect(run(JSON.stringify({ tenantId: "t", user: { name: "admin@contoso.com", type: "user" } }))).toBe(false);
      expect(run(JSON.stringify({ tenantId: "t", user: { cloudShellID: false, name: "admin@contoso.com", type: "user" } }))).toBe(false);
      expect(run(JSON.stringify({ tenantId: "t" }))).toBe(false);
      expect(run("null")).toBe(false);
    });

    it("signs in with a device code before deploying, only for that account and never in what-if mode", () => {
      const login = code.split("\n").find((l) => /&\s*az login /.test(l));
      expect(login, "an az login call").toBeDefined();
      expect(login).toMatch(/--use-device-code/);
      expect(login).toMatch(/--tenant \$TenantId/);
      // --only-show-errors would hide the device code, which az prints as a warning.
      expect(login).not.toMatch(/--only-show-errors/);
      const at = code.indexOf(login!);
      const guard = code.lastIndexOf("Test-CloudShellAutoSignIn -Account $account", at);
      expect(guard).toBeGreaterThan(0);
      expect(code.slice(guard, at)).toMatch(/-not \$script:IsWhatIf/);
      expect(at).toBeLessThan(code.indexOf("az deployment group create"));
    });

    it("doesn't change the admin's Azure CLI settings to do it", () => {
      expect(code).not.toMatch(/az config set/);
    });

    it("says to sign in again, before blaming roles, when Microsoft Graph refuses the app registration", () => {
      const line = code.split("\n").find((l) => /Creating the app registration was refused/.test(l));
      expect(line).toBeDefined();
      expect(line).toMatch(/az login --use-device-code/);
      expect(line!.indexOf("az login --use-device-code")).toBeLessThan(line!.indexOf("Application Developer"));
    });
  });

  it("suggests another region or Team when Free (F1) quota is 0", () => {
    expect(code).toMatch(/SubscriptionIsOverQuotaForSku/);
    expect(code).toMatch(/-Tier team/);
  });
});

describe("deploy/install.ps1 (Cloud Shell one-line installer)", () => {
  it("has no UTF-8 BOM (Invoke-RestMethod over HTTP does not strip a BOM before scriptblock::Create)", () => {
    const bytes = readFileSync(installerPath);
    expect(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf).toBe(false);
  });

  it.skipIf(!hasPwsh)("parses with PowerShell and runs under both iex and scriptblock invocation (matching irm over HTTP)", () => {
    const check = "$t = $null; $e = $null; [System.Management.Automation.Language.Parser]::ParseFile($env:WW_SCRIPT, [ref]$t, [ref]$e) | Out-Null; if ($e) { $e | ForEach-Object { $_.ToString() }; exit 1 }";
    expect(() => execFileSync("pwsh", ["-NoProfile", "-Command", check], { env: { ...process.env, WW_SCRIPT: installerPath }, stdio: "pipe" })).not.toThrow();

    const probe = [
      "Set-StrictMode -Version Latest",
      "$raw = [System.IO.File]::ReadAllText($env:WW_SCRIPT)",
      "[scriptblock]::Create($raw) | Out-Null",
      "$head = ($raw -split 'function Get-RecommendedTier')[0] + 'Write-Output (\"ok:\" + $Tag)'",
      "$a = $head | Invoke-Expression",
      "$a2 = $head | Invoke-Expression",
      "$b = & ([scriptblock]::Create($head)) -Tag 'v9.9.9'",
      "ConvertTo-Json -Compress -InputObject @($a, $a2, $b)",
    ].join("\n");
    const out = execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", probe], { env: { ...process.env, WW_SCRIPT: installerPath }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const parsed = JSON.parse(out) as [string, string, string];
    expect(parsed[0]).toMatch(/^ok:v\d+\.\d+\.\d+/);
    expect(parsed[1]).toBe(parsed[0]);
    expect(parsed[2]).toBe("ok:v9.9.9");
  });

  it("wraps Where-Object pipelines in @(...) before reading .Count under Set-StrictMode", () => {
    expect(installerCode).toMatch(/@\(\$directOptionKeys \| Where-Object \{ \$Bound\.ContainsKey\(\$_\) \}\)\.Count/);
  });

  it.skipIf(!hasPwsh)("recommends free up to 100 people, team up to 2,000 and organisation above (matching createUiDefinition.json)", () => {
    const body = "ConvertTo-Json -Compress -InputObject @(@(1, 100, 101, 2000, 2001, 100000) | ForEach-Object { Get-RecommendedTier -Headcount $_ })";
    expect(runFunction("Get-RecommendedTier", body, {}, installerPath)).toEqual(["free", "free", "team", "team", "organisation", "organisation"]);
  });

  it.skipIf(!hasPwsh)("recognises F1 quota errors and suggests alternate Azure regions", () => {
    const quotaBody = "ConvertTo-Json -Compress -InputObject @((Test-QuotaError 'SubscriptionIsOverQuotaForSku: no quota'), (Test-QuotaError 'This subscription has no App Service quota for free'), (Test-QuotaError 'Authorization_RequestDenied'))";
    expect(runFunction("Test-QuotaError", quotaBody, {}, installerPath)).toEqual([true, true, false]);

    const locs = runFunction("Get-AlternateLocations", "ConvertTo-Json -Compress -InputObject @(Get-AlternateLocations -CurrentLocation 'westeurope')", {}, installerPath) as string[];
    expect(locs.length).toBeGreaterThanOrEqual(4);
    expect(locs).not.toContain("westeurope");
  });

  it("downloads deploy/deploy.ps1 and every Bicep file needed to compile infra/main.bicep", () => {
    const expected = [
      "deploy/deploy.ps1",
      ...listFiles(infraDir)
        .filter((f) => (f.endsWith(".bicep") && !f.endsWith("portal.bicep")) || f.endsWith("bicepconfig.json"))
        .map((f) => `infra/${relative(infraDir, f).replace(/\\/g, "/")}`),
    ].sort();
    const quoted = [...installerCode.matchAll(/"((?:deploy|infra)\/[^"]+)"/g)].map((m) => m[1]!);
    for (const rel of expected) expect(quoted, rel).toContain(rel);
  });

  it("asks headcount and Copilot add-on, shows monthly estimates in EUR and USD, reuses deploy/deploy.ps1 and falls back on F1 quota", () => {
    expect(installerCode).toMatch(/How many people will use it\?/);
    expect(installerCode).toMatch(/Copilot chat/i);
    expect(installerCode).toMatch(/Get-RecommendedTier/);
    expect(installerCode).toMatch(/€0.*\$0|EUR 0.*\$0/);
    expect(installerCode).toMatch(/~€12.*\$13/);
    expect(installerCode).toMatch(/~€56-€170.*\$60-`?\$180/);
    expect(installerCode).toMatch(/never bills/i);
    expect(installerCode).toMatch(/& \$deployScript @deployParams/);
    expect(installerCode).toMatch(/Test-QuotaError/);
    expect(installerCode).toMatch(/\$deployParams\["Tier"\] = "team"/);
    expect(installerCode).toMatch(/\$deployParams\["Location"\] = \$nextLoc/);
  });
});
