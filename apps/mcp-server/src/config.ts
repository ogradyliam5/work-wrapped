import { createHash } from "node:crypto";
import { managedIdentityAssertion, type ClientCredential } from "./auth/credential";
import { DEFAULT_LINK_KEY_FILE, loadOrCreateLinkKey } from "./link-key";

/**
 * Server configuration, read from environment variables (see docs/mcp-apps.md).
 * Nothing here is ever sent to the UI resource or included in tool results.
 */
export type AuthMode = "dev" | "entra";
export type StoreKind = "memory" | "file" | "onedrive";

export interface EntraConfig {
  /** Home tenant of the app registration (used for OBO and as the default allow-list). */
  tenantId: string;
  clientId: string;
  /**
   * How the server authenticates for on-behalf-of: a user-assigned managed identity registered as a
   * federated credential (WW_MANAGED_IDENTITY_CLIENT_ID, preferred) or, for local development only,
   * a client secret (WW_ENTRA_CLIENT_SECRET). When both are set the managed identity wins.
   */
  credential?: ClientCredential;
  credentialKind: "managed-identity" | "secret" | "none";
  /** Accepted `aud` values, e.g. api://<clientId> plus the Copilot SSO Application ID URI. */
  audiences: string[];
  /** Tenant (`tid`) allow-list. */
  allowedTenants: string[];
  /** Delegated scope that must appear in `scp`. */
  requiredScope: string;
  /** Optional allow-list of calling client app ids (`azp`/`appid`). Empty = any. */
  allowedClientApps: string[];
  /** Graph scopes requested via OBO for the OneDrive ledger. */
  graphScopes: string[];
  /** Authority host, default https://login.microsoftonline.com */
  authorityHost: string;
}

export interface ServerConfig {
  auth: AuthMode;
  host: string;
  port: number;
  /** Public base URL of this server (no trailing slash), e.g. https://ww-mcp.contoso.com */
  publicUrl: string;
  /** Origin of the WorkWrapped web app used for deep links (no trailing slash). */
  webOrigin: string;
  /** Exact origins allowed by CORS. */
  allowedOrigins: string[];
  /** Hostnames accepted in the Host header (DNS-rebinding protection). Empty = SDK default for localhost. */
  allowedHosts: string[];
  linkSecret: string;
  linkTtlSeconds: number;
  /** Folder of the built web app this server serves (WW_WEB_ROOT); unset = found next to the server bundle. */
  webRoot?: string;
  /** What the web app reads from /config.json (all public: ids, not secrets). */
  webApp: {
    /** The web app's sign-in client (WW_WEB_CLIENT_ID; default the API registration, when one registration does both). */
    clientId: string;
    /** WW_ENTRA_TENANT_ID, or "organizations" (any work account) when unset. */
    tenantId: string;
    /**
     * Delegated scope the web app asks for to call this server: <API client id>/access_as_user. The API is
     * named by its GUID app id, not its Application ID URI, because with one registration the web app asks
     * for a token for itself, which Entra allows only with the GUID form (AADSTS90009).
     */
    apiScope: string;
    /** The API's Application ID URI (first WW_ENTRA_AUDIENCES entry): the Teams package's webApplicationInfo.resource. */
    resource: string;
  };
  /**
   * The hosted service (WW_HOSTED, work-wrapped-hosted): any organisation's people sign in, and the server
   * only serves the page. No MCP or API endpoints, no Copilot add-on and no server builds, whatever the
   * other settings say, so it never handles anyone's data.
   */
  hosted: boolean;
  /** Hosted service only: who runs it (WW_OPERATOR_NAME) and where to reach them (WW_OPERATOR_CONTACT_URL, https only). */
  operator?: { name: string; contactUrl?: string };
  /** Hosted service only: Microsoft's admin consent link that adds WorkWrapped to an organisation (WW_ADD_TO_ORGANISATION_URL, https only). */
  addToOrganisationUrl?: string;
  /** The Copilot add-on was chosen at deployment (WW_COPILOT_ADDON): the Teams package may include the agent. */
  copilotAddOn: boolean;
  /** Microsoft Entra SSO registration ("auth config") id from the Teams Developer Portal (WW_MCP_AUTH_CONFIG_ID). */
  mcpAuthConfigId?: string;
  /** Contact address for the Copilot plugin (WW_CONTACT_EMAIL). Optional. */
  contactEmail?: string;
  store: StoreKind;
  dataDir: string;
  /** Allow generate_wrapped to build a synthetic demo report; server builds then use the sample year too. */
  allowDemo: boolean;
  /**
   * Whether the Copilot add-on may build stories on the server (WW_SERVER_BUILDS, default on).
   * Off keeps today's link-out to the web app and leaves the generation tools out (the hosted variant).
   */
  serverBuilds: boolean;
  /** Server builds (Copilot add-on): builds at once on this instance (more wait as queued) and how long finished job state is kept. */
  generation: {
    maxConcurrent: number;
    jobTtlMinutes: number;
    /** Organisation tier: Azure Table for build progress (WW_JOB_TABLE_URL), so any instance can answer a progress check. */
    tableUrl?: string;
    /** Builds at once across all instances (WW_MAX_CONCURRENT_JOBS_TOTAL); unset means a per-instance limit only. */
    maxConcurrentTotal?: number;
  };
  devUser: { id: string; displayName: string };
  /** User-assigned managed identity (WW_MANAGED_IDENTITY_CLIENT_ID): the on-behalf-of credential and, on Organisation, Table storage access. */
  managedIdentityClientId?: string;
  entra?: EntraConfig;
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return /^(1|true|yes|on)$/i.test(value);
}

const trimSlash = (s: string) => s.replace(/\/+$/, "");

/** An absolute https URL, or undefined: anything else (javascript:, http:, junk) never reaches a page as a link. */
function httpsUrl(value: string | undefined): string | undefined {
  const v = value?.trim();
  if (!v) return undefined;
  try {
    return new URL(v).protocol === "https:" ? v : undefined;
  } catch {
    return undefined;
  }
}

function hostedSettings(env: NodeJS.ProcessEnv): Pick<ServerConfig, "operator" | "addToOrganisationUrl"> {
  const name = env.WW_OPERATOR_NAME?.trim();
  const contactUrl = httpsUrl(env.WW_OPERATOR_CONTACT_URL);
  const addToOrganisationUrl = httpsUrl(env.WW_ADD_TO_ORGANISATION_URL);
  return {
    ...(name ? { operator: { name, ...(contactUrl ? { contactUrl } : {}) } } : {}),
    ...(addToOrganisationUrl ? { addToOrganisationUrl } : {}),
  };
}

/**
 * Microsoft 365 Copilot renders MCP App widgets on a per-server origin:
 * `{sha256(mcp-server-domain)}.widget-renderer.usercontent.microsoft` (Learn: plugin-mcp-apps).
 * Verify against https://aka.ms/mcpwidgeturlgenerator and override with WW_ALLOWED_ORIGINS if it differs.
 */
export function copilotWidgetOrigin(publicUrl: string): string | undefined {
  try {
    const host = new URL(publicUrl).hostname;
    if (!host || host === "localhost" || host === "127.0.0.1") return undefined;
    return `https://${createHash("sha256").update(host).digest("hex")}.widget-renderer.usercontent.microsoft`;
  } catch {
    return undefined;
  }
}

function credentialFrom(env: NodeJS.ProcessEnv): Pick<EntraConfig, "credential" | "credentialKind"> {
  const miClientId = env.WW_MANAGED_IDENTITY_CLIENT_ID;
  if (miClientId) return { credentialKind: "managed-identity", credential: { kind: "assertion", getAssertion: managedIdentityAssertion({ clientId: miClientId, env }) } };
  if (env.WW_ENTRA_CLIENT_SECRET) return { credentialKind: "secret", credential: { kind: "secret", secret: env.WW_ENTRA_CLIENT_SECRET } };
  return { credentialKind: "none" };
}

/** Startup log line naming the on-behalf-of credential in use. Never includes a secret or an id. */
export function credentialLogLine(config: Pick<ServerConfig, "entra">): string {
  switch (config.entra?.credentialKind) {
    case undefined:
      return "";
    case "managed-identity":
      return "  on-behalf-of credential: managed identity (federated credential, no secret)";
    case "secret":
      return "  on-behalf-of credential: client secret (local development only; use a managed identity in Azure)";
    default:
      return "  on-behalf-of credential: none (OneDrive and server builds are unavailable)";
  }
}

/** The API's Application ID URI: the first configured audience that is a URI, else api://<clientId>. */
function apiResource(entra: EntraConfig): string {
  return entra.audiences.find((a) => a.includes("://")) ?? `api://${entra.clientId}`;
}

export const DEV_LINK_SECRET = "workwrapped-dev-link-secret-not-for-production";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const auth: AuthMode = env.WW_AUTH === "entra" ? "entra" : "dev";
  const host = env.WW_HOST ?? "127.0.0.1";
  const port = Number(env.WW_PORT ?? env.PORT ?? 3978);
  const publicUrl = trimSlash(env.WW_PUBLIC_URL ?? `http://localhost:${port}`);
  const webOrigin = trimSlash(env.WW_WEB_ORIGIN ?? "http://localhost:5173");

  // Unset in Azure: the key lives in a file on persistent storage, created once (templates never hold it).
  const linkSecret = env.WW_LINK_SECRET ?? (auth === "dev" ? DEV_LINK_SECRET : loadOrCreateLinkKey(env.WW_LINK_SECRET_FILE || DEFAULT_LINK_KEY_FILE));
  if (auth === "entra" && linkSecret.length < 32) {
    throw new Error("WW_LINK_SECRET must be set to at least 32 characters when WW_AUTH=entra.");
  }

  const widgetOrigin = copilotWidgetOrigin(publicUrl);
  const allowedOrigins = env.WW_ALLOWED_ORIGINS
    ? list(env.WW_ALLOWED_ORIGINS)
    : [webOrigin, ...(widgetOrigin ? [widgetOrigin] : [])];

  let entra: EntraConfig | undefined;
  if (auth === "entra") {
    const tenantId = env.WW_ENTRA_TENANT_ID ?? "";
    const clientId = env.WW_ENTRA_CLIENT_ID ?? "";
    if (!tenantId || !clientId) throw new Error("WW_ENTRA_TENANT_ID and WW_ENTRA_CLIENT_ID are required when WW_AUTH=entra.");
    entra = {
      tenantId,
      clientId,
      ...credentialFrom(env),
      audiences: env.WW_ENTRA_AUDIENCES ? list(env.WW_ENTRA_AUDIENCES) : [`api://${clientId}`, clientId],
      allowedTenants: env.WW_ENTRA_ALLOWED_TENANTS ? list(env.WW_ENTRA_ALLOWED_TENANTS) : [tenantId],
      requiredScope: env.WW_ENTRA_REQUIRED_SCOPE ?? "access_as_user",
      allowedClientApps: list(env.WW_ENTRA_ALLOWED_CLIENT_APPS),
      graphScopes: env.WW_GRAPH_SCOPES ? list(env.WW_GRAPH_SCOPES) : ["https://graph.microsoft.com/Files.ReadWrite"],
      authorityHost: trimSlash(env.WW_ENTRA_AUTHORITY_HOST ?? "https://login.microsoftonline.com"),
    };
  }

  const hosted = bool(env.WW_HOSTED, false);
  const defaultStore: StoreKind = auth === "entra" ? "onedrive" : "file";
  const store = (["memory", "file", "onedrive"] as const).find((s) => s === env.WW_STORE) ?? defaultStore;

  return {
    auth,
    host,
    port,
    publicUrl,
    webOrigin,
    allowedOrigins,
    allowedHosts: list(env.WW_ALLOWED_HOSTS),
    linkSecret,
    linkTtlSeconds: Math.max(60, Number(env.WW_LINK_TTL_SECONDS ?? 900) || 900),
    ...(env.WW_WEB_ROOT ? { webRoot: env.WW_WEB_ROOT } : {}),
    webApp: {
      clientId: env.WW_WEB_CLIENT_ID || entra?.clientId || "",
      tenantId: env.WW_ENTRA_TENANT_ID || "organizations",
      apiScope: entra ? `${entra.clientId}/${entra.requiredScope}` : "",
      resource: entra ? apiResource(entra) : "",
    },
    hosted,
    ...(hosted ? hostedSettings(env) : {}),
    copilotAddOn: !hosted && bool(env.WW_COPILOT_ADDON, false),
    ...(env.WW_MCP_AUTH_CONFIG_ID?.trim() ? { mcpAuthConfigId: env.WW_MCP_AUTH_CONFIG_ID.trim() } : {}),
    ...(env.WW_CONTACT_EMAIL?.trim() ? { contactEmail: env.WW_CONTACT_EMAIL.trim() } : {}),
    store,
    dataDir: env.WW_DATA_DIR ?? ".data",
    allowDemo: bool(env.WW_ALLOW_DEMO, auth === "dev"),
    serverBuilds: !hosted && bool(env.WW_SERVER_BUILDS, true),
    generation: {
      maxConcurrent: Math.max(1, Math.floor(Number(env.WW_MAX_CONCURRENT_JOBS ?? 1)) || 1),
      jobTtlMinutes: Math.max(5, Math.floor(Number(env.WW_JOB_TTL_MINUTES ?? 30)) || 30),
      ...(env.WW_JOB_TABLE_URL ? { tableUrl: trimSlash(env.WW_JOB_TABLE_URL) } : {}),
      ...(Number(env.WW_MAX_CONCURRENT_JOBS_TOTAL) >= 1 ? { maxConcurrentTotal: Math.floor(Number(env.WW_MAX_CONCURRENT_JOBS_TOTAL)) } : {}),
    },
    devUser: { id: env.WW_DEV_USER_ID ?? "dev-user", displayName: env.WW_DEV_USER_NAME ?? "Dev User" },
    ...(env.WW_MANAGED_IDENTITY_CLIENT_ID ? { managedIdentityClientId: env.WW_MANAGED_IDENTITY_CLIENT_ID } : {}),
    entra,
  };
}
