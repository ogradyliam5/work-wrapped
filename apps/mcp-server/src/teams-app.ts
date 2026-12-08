import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Express } from "express";
import serverPackage from "../package.json" with { type: "json" };
import type { ServerConfig } from "./config";
import { createZip, type ZipEntry } from "./zip";

/**
 * The Teams / Microsoft 365 app package (/teams-app.zip), built on request from this deployment's
 * settings (as the retired New-TeamsAppPackage.ps1 filled the same template): a personal tab
 * for the web app and, once the Copilot add-on's single sign-on step is done, the declarative agent.
 * Nothing in it is secret: host names and client ids.
 */

/** Namespace for WorkWrapped's name-based (v5) Teams app ids. Never change it: the id must stay stable. */
export const TEAMS_APP_ID_NAMESPACE = "399246d7-abd9-4082-be9d-656bd9c4fc2c";

/** RFC 4122 version 5 (SHA-1, name-based) UUID. */
export function uuidV5(namespace: string, name: string): string {
  const hash = createHash("sha1").update(Buffer.from(namespace.replace(/-/g, ""), "hex")).update(name, "utf8").digest();
  const b = hash.subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x50;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The Teams app id: derived from the web client id, so every rebuild (and every redeploy) gives the same one. */
export const teamsAppId = (webClientId: string) => uuidV5(TEAMS_APP_ID_NAMESPACE, `teams-app:${webClientId.toLowerCase()}`);

/** Teams wants MAJOR.MINOR.PATCH; a release's prerelease or build suffix is dropped. */
export function teamsAppVersion(version: string): string {
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)/.exec(version)?.[0] ?? "1.0.0";
}

export interface TeamsTemplate {
  /** manifest.template.json, color.png and outline.png */
  manifestDir: string;
  /** declarativeAgent.json and ai-plugin.json (Agents Toolkit ${{VAR}} placeholders) */
  agentDir: string;
}

/** Copied beside the server bundle (deploy/teams-app), else the repository's own files when running from source. */
export function defaultTeamsTemplate(): TeamsTemplate | undefined {
  const at = (...parts: string[]) => fileURLToPath(new URL(parts.join("/"), import.meta.url));
  const candidates: TeamsTemplate[] = [
    { manifestDir: at("..", "teams-app"), agentDir: at("..", "teams-app", "declarative-agent") },
    { manifestDir: at("..", "..", "..", "deploy", "teams-app"), agentDir: at("..", "..", "..", "agents", "declarative-agent", "appPackage") },
  ];
  return candidates.find((c) => existsSync(join(c.manifestDir, "manifest.template.json")));
}

export interface TeamsPackageSettings {
  /** Public host of the web app (no scheme). */
  host: string;
  webClientId: string;
  /** webApplicationInfo.resource: the API's Application ID URI. */
  resource: string;
  version: string;
  publisherName?: string;
  /** Both set: the package includes the Copilot agent whose MCP plugin points here. */
  mcpServerUrl?: string;
  mcpAuthConfigId?: string;
  contactEmail?: string;
}

// JSON-escape a value for insertion between the template's quotes.
const jsonText = (value: string) => JSON.stringify(value).slice(1, -1);

function fill(text: string, values: Record<string, string>, pattern: RegExp, file: string): string {
  const filled = text.replace(pattern, (whole, key: string) => (key in values ? jsonText(values[key]!) : whole));
  const left = pattern.exec(filled);
  pattern.lastIndex = 0;
  if (left) throw new Error(`Unfilled placeholder in ${file}: ${left[0]}`);
  return filled;
}

const MANIFEST_PLACEHOLDER = /\{\{([A-Z_]+)\}\}/g;
const AGENT_PLACEHOLDER = /\$\{\{([A-Z_]+)\}\}/g;

export function buildTeamsAppPackage(settings: TeamsPackageSettings, template: TeamsTemplate): Buffer {
  const site = `https://${settings.host}`;
  const manifestText = fill(
    readFileSync(join(template.manifestDir, "manifest.template.json"), "utf8"),
    {
      APP_VERSION: teamsAppVersion(settings.version),
      TEAMS_APP_ID: teamsAppId(settings.webClientId),
      PUBLISHER_NAME: settings.publisherName ?? "WorkWrapped",
      WEBSITE_URL: `${site}/`,
      PRIVACY_URL: `${site}/privacy.html`,
      TERMS_OF_USE_URL: `${site}/terms.html`,
      WEB_HOST: settings.host,
      WEB_CLIENT_ID: settings.webClientId.toLowerCase(),
      WEB_RESOURCE: settings.resource,
    },
    MANIFEST_PLACEHOLDER,
    "manifest.json",
  );
  const manifest = JSON.parse(manifestText) as Record<string, unknown>;

  const files: ZipEntry[] = [];
  if (settings.mcpServerUrl && settings.mcpAuthConfigId) {
    const values = {
      APP_NAME_SUFFIX: "",
      WEB_HOST: settings.host,
      WW_MCP_SERVER_URL: settings.mcpServerUrl,
      WW_MCP_AUTH_CONFIG_ID: settings.mcpAuthConfigId,
      WW_CONTACT_EMAIL: settings.contactEmail ?? "",
    };
    for (const file of ["declarativeAgent.json", "ai-plugin.json"]) {
      const doc = JSON.parse(fill(readFileSync(join(template.agentDir, file), "utf8"), values, AGENT_PLACEHOLDER, file)) as Record<string, unknown>;
      if (file === "ai-plugin.json" && !settings.contactEmail) delete doc.contact_email;
      files.push({ name: file, data: `${JSON.stringify(doc, null, 2)}\n` });
    }
    manifest.copilotAgents = { declarativeAgents: [{ id: "workwrappedDeclarativeAgent", file: "declarativeAgent.json" }] };
  }

  return createZip([
    { name: "manifest.json", data: `${JSON.stringify(manifest, null, 2)}\n` },
    { name: "color.png", data: readFileSync(join(template.manifestDir, "color.png")) },
    { name: "outline.png", data: readFileSync(join(template.manifestDir, "outline.png")) },
    ...files,
  ]);
}

const GUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** GET /teams-app.zip for this deployment. */
export function mountTeamsApp(app: Express, config: ServerConfig, template: TeamsTemplate | undefined = defaultTeamsTemplate()): void {
  app.get("/teams-app.zip", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const { clientId, resource } = config.webApp;
    if (!GUID.test(clientId) || !resource) {
      res.status(503).type("text/plain").send("The Teams app needs sign-in to be configured on this server first (WW_ENTRA_CLIENT_ID, or WW_WEB_CLIENT_ID).");
      return;
    }
    if (!template) {
      res.status(503).type("text/plain").send("The Teams app template isn't installed beside the server.");
      return;
    }
    const zip = buildTeamsAppPackage(
      {
        host: new URL(config.publicUrl).host,
        webClientId: clientId,
        resource,
        version: serverPackage.version,
        // The hosted service is published by whoever runs it (Teams allows 32 characters), and never carries the Copilot agent.
        ...(config.hosted && config.operator ? { publisherName: [...config.operator.name].slice(0, 32).join("") } : {}),
        ...(!config.hosted && config.copilotAddOn && config.mcpAuthConfigId ? { mcpServerUrl: `${config.publicUrl}/mcp`, mcpAuthConfigId: config.mcpAuthConfigId } : {}),
        ...(config.contactEmail ? { contactEmail: config.contactEmail } : {}),
      },
      template,
    );
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="workwrapped-teams-app.zip"');
    res.send(zip);
  });
}
