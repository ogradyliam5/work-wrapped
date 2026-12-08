import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** deploy/deploy.ps1: the Cloud Shell path, a thin wrapper over the same template as the button. */
const path = fileURLToPath(new URL("../deploy/deploy.ps1", import.meta.url));
const script = readFileSync(path, "utf8");
const hasPwsh = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" }).status === 0;
const code = script.replace(/<#[\s\S]*?#>/g, "").split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");

/**
 * Runs one of the script's functions on its own: pwsh parses deploy.ps1, defines only that function
 * (nothing else in the script runs, so no az call is made) and evaluates `body`, which prints JSON.
 */
function runFunction(name: string, body: string, env: Record<string, string> = {}): unknown {
  const ps = [
    "Set-StrictMode -Version Latest",
    "$ErrorActionPreference = 'Stop'",
    "$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:WW_SCRIPT, [ref]$null, [ref]$null)",
    "$fn = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $env:WW_FUNCTION }, $true)",
    "if (-not $fn) { throw \"deploy.ps1 has no function $($env:WW_FUNCTION)\" }",
    ". ([scriptblock]::Create($fn.Extent.Text))",
    body,
  ].join("\n");
  const out = execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", ps], { env: { ...process.env, WW_SCRIPT: path, WW_FUNCTION: name, ...env }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(out);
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
});
