import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type RequestHandler } from "express";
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

/** /config.json: what the web app needs to sign in and reach this server. Ids only, never secrets. */
export function webRuntimeConfig(config: ServerConfig): Record<string, string> {
  const out: Record<string, string> = {};
  if (config.webApp.clientId) out.clientId = config.webApp.clientId;
  out.tenantId = config.webApp.tenantId;
  out.mcpOrigin = config.publicUrl;
  if (config.webApp.apiScope) out.apiScope = config.webApp.apiScope;
  return out;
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

  if (!webRoot || !existsSync(join(webRoot, "index.html"))) return;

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
