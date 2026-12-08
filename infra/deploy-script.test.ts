import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** deploy/deploy.ps1: the Cloud Shell path, a thin wrapper over the same template as the button. */
const path = fileURLToPath(new URL("../deploy/deploy.ps1", import.meta.url));
const script = readFileSync(path, "utf8");
const hasPwsh = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" }).status === 0;
const code = script.replace(/<#[\s\S]*?#>/g, "").split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");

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

  it("prints the admin consent link before anything else", () => {
    const tail = code.slice(code.indexOf("WorkWrapped is deployed."));
    const consent = tail.indexOf("adminConsentUrl");
    expect(consent).toBeGreaterThan(0);
    expect(consent).toBeLessThan(tail.indexOf("$appUrl/"));
    expect(consent).toBeLessThan(tail.indexOf("teamsAppPackageUrl"));
  });
});
