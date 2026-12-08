import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import type { ServerConfig } from "./config";

/**
 * Serving the WorkWrapped web app from this server (one App Service per organisation), with the
 * headers, CSP and route rules Azure Static Web Apps applied (the old staticwebapp.config.json).
 *
 * The page talks only to its own origin (this server: /config.json, /api/export/verify) and to
 * Microsoft, so the CSP needs no per-deployment patching.
 */
export const WEB_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // The pipeline runs in a module worker served from /assets.
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://graph.microsoft.com https://login.microsoftonline.com https://*.sharepoint.com https://*.svc.ms",
  "frame-src https://login.microsoftonline.com",
  // Teams, Outlook and the Microsoft 365 app host the web app as a personal tab.
  "frame-ancestors 'self' https://teams.microsoft.com https://*.teams.microsoft.com https://*.cloud.microsoft https://outlook.office.com https://outlook.office365.com https://*.office.com https://*.microsoft365.com",
  "base-uri 'self'",
  "form-action 'self' https://login.microsoftonline.com",
  "object-src 'none'",
].join("; ");

/** Static Web Apps' globalHeaders, sent on every response. */
export const WEB_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": WEB_CSP,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

export const securityHeaders: RequestHandler = (_req, res, next) => {
  for (const [name, value] of Object.entries(WEB_SECURITY_HEADERS)) res.setHeader(name, value);
  next();
};

/**
 * The built web app: WW_WEB_ROOT, else `../web` next to the server bundle (deploy/web beside
 * deploy/src/server.mjs), else the workspace build (apps/web/dist) when running from source.
 */
export function defaultWebRoot(): string | undefined {
  const candidates = [["..", "web"], ["..", "..", "web", "dist"]].map((p) => fileURLToPath(new URL(p.join("/"), import.meta.url)));
  return candidates.find((dir) => existsSync(join(dir, "index.html")));
}

/**
 * /config.json: what the web app needs to sign in and reach this server. Ids and public addresses only,
 * never secrets. The contract the web app reads is RuntimeConfig in apps/web/src/lib/config.ts.
 */
export function webRuntimeConfig(config: ServerConfig): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  if (config.webApp.clientId) out.clientId = config.webApp.clientId;
  out.tenantId = config.webApp.tenantId;
  if (config.hosted) {
    // The hosted service has no MCP endpoints or API, so no MCP origin or API scope: only what its pages show.
    out.hosted = true;
    if (config.operator) {
      out.operatorName = config.operator.name;
      if (config.operator.contactUrl) out.operatorContactUrl = config.operator.contactUrl;
    }
    if (config.addToOrganisationUrl) out.addToOrganisationUrl = config.addToOrganisationUrl;
    return out;
  }
  out.mcpOrigin = config.publicUrl;
  if (config.webApp.apiScope) out.apiScope = config.webApp.apiScope;
  return out;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);

/**
 * The privacy and terms pages as the hosted service serves them: the parts that say "your organisation runs
 * this" (data-ww-self-hosted) go, the hosted wording (data-ww-hosted, hidden in the file) shows, and the
 * operator's name and contact link fill their places. An organisation's own deployment serves the files as they are.
 * The name and address go in through replacer functions, never as replacement strings, so a "$&" or "$'" in them
 * stays as written instead of being expanded.
 */
export function hostedPage(html: string, operator: ServerConfig["operator"]): string {
  const name = escapeHtml(operator?.name ?? "the operator named on the WorkWrapped home page");
  const contact = operator?.contactUrl;
  return html
    .replace(/[ \t]*<(\w+)\b[^>]*\sdata-ww-self-hosted\b[^>]*>[\s\S]*?<\/\1>(\r?\n)?/g, "")
    .replace(/ data-ww-hosted hidden/g, "")
    .replace(/<span data-ww-operator><\/span>/g, () => name)
    .replace(/<a data-ww-contact>([\s\S]*?)<\/a>/g, (_whole, text: string) => (contact ? `<a href="${escapeHtml(contact)}">${text}</a>` : ""));
}

/** Microsoft's admin consent page sends the admin back here; the web app's #/added says what happened. */
function consentReturn(req: Request, res: Response): void {
  const error = typeof req.query.error === "string" ? req.query.error : undefined;
  res.setHeader("Cache-Control", "no-store");
  // Only an error code goes on (never Microsoft's free-text description), and only a plain one.
  res.redirect(302, error === undefined ? "/#/added" : `/#/added?error=${/^[a-z_]{1,64}$/.test(error) ? error : "unknown"}`);
}

// Static Web Apps' navigationFallback excluded /assets/* and these file types: those 404 when missing.
const FILE_LIKE = /\.(css|js|woff2|png|svg|ico|json|html)$/i;
// Server endpoints never fall back to the app page.
const SERVER_PATHS = /^\/(mcp|api|\.well-known)(\/|$)/;

const isHashedAsset = (path: string) => /[\\/]assets[\\/]/.test(path) && /\.(js|css|woff2)$/.test(path);

/** Mounts /config.json, the web app's files and the navigation fallback. Call after the API routes. */
export function mountWebApp(app: Express, config: ServerConfig, webRoot: string | undefined): void {
  app.get("/config.json", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(webRuntimeConfig(config));
  });
  // The hosted service's admin consent link returns here (registered as a redirect URI by the template).
  if (config.hosted) app.get("/added", consentReturn);

  if (!webRoot || !existsSync(join(webRoot, "index.html"))) return;

  if (config.hosted) {
    // express.static decodes and normalises the path before it looks for a file, so /%70rivacy.html, //privacy.html
    // or /assets/..%2Fprivacy.html would reach the raw file. Resolve the path the same way and compare files instead.
    const hostedPages = new Map(["privacy.html", "terms.html"].map((name) => [join(webRoot, name).toLowerCase(), join(webRoot, name)]));
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      let path: string;
      try {
        path = decodeURIComponent(req.path);
      } catch {
        return next(); // express.static answers 400
      }
      const file = hostedPages.get(join(webRoot, path).replace(/[\\/]+$/, "").toLowerCase());
      if (!file || !existsSync(file)) return next();
      res.setHeader("Cache-Control", "no-cache");
      res.type("html").send(hostedPage(readFileSync(file, "utf8"), config.operator));
    });
  }

  app.use(
    express.static(webRoot, {
      index: "index.html",
      setHeaders: (res, path) => {
        res.setHeader("Cache-Control", isHashedAsset(path) ? "public, max-age=31536000, immutable" : "no-cache");
      },
    }),
  );

  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (req.path.startsWith("/assets/") || FILE_LIKE.test(req.path) || SERVER_PATHS.test(req.path)) return next();
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(join(webRoot, "index.html"));
  });
}
