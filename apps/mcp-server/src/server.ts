import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { hostHeaderValidation, localhostHostValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { RESOURCE_MIME_TYPE, RESOURCE_URI_META_KEY } from "@modelcontextprotocol/ext-apps/server";
import type { ServerConfig } from "./config";
import { createIdentityResolver, type IdentityResolver } from "./identity";
import { ConsentRequiredError, createOboTokenProvider } from "./auth/obo";
import { credentialStatus } from "./auth/credential";
import { verifyExportToken } from "./links";
import { createWrappedTools, PLAYER_RESOURCE_URI, runTool, type ServiceDeps, type ToolContext, type ToolDefinition } from "./tools";
import { isPlayerBuilt, loadPlayerHtml, PLAYER_CSP } from "./ui-resource";
import { defaultWebRoot, mountWebApp, securityHeaders } from "./web";
import { mountTeamsApp } from "./teams-app";

export const SERVER_INFO = { name: "workwrapped", title: "WorkWrapped", version: "0.1.0" } as const;

export const SERVER_INSTRUCTIONS = [
  "WorkWrapped is the signed-in user's private, evidence-backed year in review of their Microsoft 365 work (like Spotify Wrapped).",
  "Use open_wrapped to show the animated story; get_wrapped_report / get_wrapped_scene / get_project_details to answer questions in text;",
  "to build a story here (no need to leave Copilot) use start_generation once the user agrees the period, then get_generation_status (waitSeconds up to 20) until it is complete, then open_wrapped; cancel_generation stops it;",
  "get_achievement_evidence when the user asks how a highlight is known; save_user_review, edit_projects, exclude_person and update_report_preferences when they correct or change it;",
  "apply_story_patch only when the user asks you to reword their story: it can never change a number or add a highlight.",
  "The data is private to the user: never send it to anyone or suggest sharing unless the user asks; exports go through request_report_export.",
  "Statistics come from deterministic counts; say 'at least' when a metric's completeness is 'lower-bound'.",
].join(" ");

/** Tool `_meta` for tools that render the player (both the current and the legacy key, as registerAppTool does). */
export const PLAYER_TOOL_META = {
  ui: { resourceUri: PLAYER_RESOURCE_URI, visibility: ["model", "app"] },
  [RESOURCE_URI_META_KEY]: PLAYER_RESOURCE_URI,
} as const;

export const PLAYER_RESOURCE_META = { ui: { csp: PLAYER_CSP, prefersBorder: false } } as const;

/**
 * Build an McpServer exposing the WorkWrapped tools and the player UI resource.
 * Identity is resolved per call from the transport's validated AuthInfo, never from arguments.
 */
export function createMcpServer(opts: { tools: ToolDefinition[]; resolveIdentity: IdentityResolver }): McpServer {
  const server = new McpServer(SERVER_INFO, { capabilities: { tools: {}, resources: {} }, instructions: SERVER_INSTRUCTIONS });

  for (const tool of opts.tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
        annotations: { title: tool.title, ...tool.annotations },
        ...(tool.ui ? { _meta: PLAYER_TOOL_META } : {}),
      },
      async (args: unknown, extra) => {
        const progressToken = extra._meta?.progressToken;
        const extras: Omit<ToolContext, "identity"> = {
          signal: extra.signal,
          ...(progressToken !== undefined
            ? {
                progress: async (progress: number, total: number, message: string) => {
                  try {
                    await extra.sendNotification({ method: "notifications/progress", params: { progressToken, progress, total, message } });
                  } catch {
                    // The client may have gone; progress is best-effort.
                  }
                },
              }
            : {}),
        };
        return runTool(tool, args, () => opts.resolveIdentity(extra.authInfo), extras);
      },
    );
  }

  // Equivalent to ext-apps registerAppResource(): MCP Apps MIME type + _meta.ui on listing and content.
  server.registerResource(
    "WorkWrapped player",
    PLAYER_RESOURCE_URI,
    {
      title: "WorkWrapped player",
      description: "Interactive, animated WorkWrapped story player (MCP App).",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: PLAYER_RESOURCE_META,
    },
    async () => {
      const { html } = await loadPlayerHtml();
      return { contents: [{ uri: PLAYER_RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: html, _meta: PLAYER_RESOURCE_META }] };
    },
  );

  return server;
}

// ------------------------------------------------------------------ HTTP

const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** CORS limited to configured origins. Requests without Origin (server-to-server, e.g. Copilot's backend) pass. */
export function corsMiddleware(config: Pick<ServerConfig, "allowedOrigins" | "auth">): RequestHandler {
  const allowed = new Set(config.allowedOrigins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (!origin) return next();
    const ok = allowed.has(origin) || (config.auth === "dev" && LOOPBACK_ORIGIN.test(origin));
    if (!ok) {
      res.status(403).json({ error: "origin_not_allowed" });
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID");
    res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, WWW-Authenticate");
    res.setHeader("Access-Control-Max-Age", "600");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  };
}

export function protectedResourceMetadataUrl(config: ServerConfig): string {
  return `${config.publicUrl}/.well-known/oauth-protected-resource/mcp`;
}

/** Progress notifications need a streamed (SSE) response; every other request gets plain JSON. */
function wantsProgress(body: unknown): boolean {
  const msgs = Array.isArray(body) ? body : [body];
  return msgs.some((m) => {
    const msg = m as { method?: unknown; params?: { _meta?: { progressToken?: unknown } } } | null;
    return msg?.method === "tools/call" && msg.params?._meta?.progressToken !== undefined;
  });
}

function isToolCall(body: unknown): boolean {
  const msgs = Array.isArray(body) ? body : [body];
  return msgs.some((m) => (m as { method?: unknown } | null)?.method === "tools/call");
}

export interface HttpAppOptions {
  config: ServerConfig;
  service: Omit<ServiceDeps, "config">;
  /** Required when config.auth === "entra". */
  verifier?: OAuthTokenVerifier;
  /** Built web app to serve (default: config.webRoot, else found next to the server bundle). */
  webRoot?: string;
}

/** The MCP endpoint (Copilot add-on), its protected-resource metadata and the export-link check. */
function mountMcpAndApi(app: Express, config: ServerConfig, service: HttpAppOptions["service"], verifier: OAuthTokenVerifier | undefined): void {
  const tools = createWrappedTools({ ...service, config });
  const resolveIdentity = createIdentityResolver(config);

  const auth: RequestHandler[] = [];
  if (config.auth === "entra") {
    if (!verifier || !config.entra) throw new Error("Entra auth requires a token verifier and Entra configuration.");
    const entra = config.entra;
    const prm = {
      resource: `${config.publicUrl}/mcp`,
      authorization_servers: [`${entra.authorityHost}/${entra.tenantId}/v2.0`],
      scopes_supported: [`${entra.audiences[0] ?? `api://${entra.clientId}`}/${entra.requiredScope}`],
      bearer_methods_supported: ["header"],
      resource_name: "WorkWrapped",
    };
    app.get(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"], (_req, res) => {
      res.json(prm);
    });
    auth.push(requireBearerAuth({ verifier, resourceMetadataUrl: protectedResourceMetadataUrl(config) }));

    if (service.store.kind === "onedrive") {
      // Ask for downstream (Graph) consent up front: a 401 makes Copilot re-prompt sign-in/consent.
      auth.push(async (req: Request, res: Response, next: NextFunction) => {
        if (!isToolCall(req.body) || !req.auth) return next();
        const tid = (req.auth.extra?.claims as { tid?: string } | undefined)?.tid;
        try {
          await createOboTokenProvider(entra, req.auth.token, { tenantId: tid }).getToken(entra.graphScopes);
        } catch (err) {
          if (err instanceof ConsentRequiredError) {
            res.set("WWW-Authenticate", `Bearer error="invalid_token", error_description="consent_required", resource_metadata="${protectedResourceMetadataUrl(config)}"`);
            res.status(401).json({ error: "consent_required" });
            return;
          }
          // Other OBO failures surface as tool errors.
        }
        next();
      });
    }
  }

  app.post("/mcp", ...auth, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const server = createMcpServer({ tools, resolveIdentity });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: !wantsProgress(req.body) });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed (stateless server)." }, id: null });
  };
  app.get("/mcp", ...auth, methodNotAllowed);
  app.delete("/mcp", ...auth, methodNotAllowed);

  // Lets the web app check an export link minted here (bound to the same signed-in user).
  app.post("/api/export/verify", ...auth, (req: Request, res: Response) => {
    const token = typeof req.body?.token === "string" ? req.body.token : "";
    let userId: string;
    try {
      userId = resolveIdentity(req.auth).userId;
    } catch {
      res.status(401).json({ ok: false, reason: "unauthenticated" });
      return;
    }
    const result = verifyExportToken(config.linkSecret, token, { userId });
    if (!result.ok) {
      res.status(result.reason === "expired" ? 410 : 403).json({ ok: false, reason: result.reason });
      return;
    }
    res.json({ ok: true, reportId: result.payload.r, slideIds: result.payload.s ?? null, expiresAt: new Date(result.payload.exp * 1000).toISOString() });
  });
}

export function createHttpApp({ config, service, verifier, webRoot = config.webRoot ?? defaultWebRoot() }: HttpAppOptions): Express {
  const loopbackHost = ["127.0.0.1", "localhost", "::1"].includes(config.host);
  const allowedHosts = config.allowedHosts.length
    ? config.allowedHosts
    : loopbackHost
      ? undefined
      : [new URL(config.publicUrl).hostname, "localhost", "127.0.0.1"];
  const app = express();
  app.disable("x-powered-by");
  // The headers Static Web Apps sent with the web app (CSP, HSTS, nosniff, no-referrer...), on every response.
  app.use(securityHeaders);

  // Liveness/readiness: registered before Host validation so platform probes (which may use the
  // pod IP as Host) succeed. Exposes no user data.
  app.get(["/healthz", "/health"], async (_req, res) => {
    res.json({
      status: "ok",
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      auth: config.auth,
      store: service.store.kind,
      ui: (await isPlayerBuilt()) ? "built" : "missing",
      // Which on-behalf-of credential is configured and whether the last managed-identity request worked; never the credential.
      ...(config.entra ? { credential: config.entra.credentialKind, credentialCheck: credentialStatus.state } : {}),
    });
  });

  // DNS-rebinding protection (same behaviour as the SDK's createMcpExpressApp), then body parsing and CORS.
  if (allowedHosts) app.use(hostHeaderValidation(allowedHosts));
  else if (loopbackHost) app.use(localhostHostValidation());
  app.use(express.json({ limit: "256kb" }));
  app.use(corsMiddleware(config));

  // The hosted service (work-wrapped-hosted) only serves the page: no MCP or API endpoints (they answer
  // 404), so it never receives anyone's token or data.
  if (!config.hosted) mountMcpAndApi(app, config, service, verifier);

  // The Teams / Microsoft 365 app package for this deployment, built on request from its settings.
  mountTeamsApp(app, config);
  // The web app (same origin as the MCP endpoints): /config.json, its files and the navigation fallback.
  mountWebApp(app, config, webRoot);

  // Final error handler: generic message, no stack traces or internals.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error("[http] unhandled error:", err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
  });

  return app;
}
