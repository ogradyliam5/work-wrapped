import { createHash } from "node:crypto";
import type { EntraConfig } from "../config";
import { clientAuthFields, CredentialUnavailableError } from "./credential";

/** Same shape as @workwrapped/graph's TokenProvider. */
export interface TokenProvider {
  getToken(scopes: string[]): Promise<string>;
}

/** Downstream consent or step-up is needed before WorkWrapped can read this data. `scopes` are the ones asked for. */
export class ConsentRequiredError extends Error {
  constructor(
    readonly scopes: string[] = [],
    message = "WorkWrapped needs your permission to read this Microsoft 365 data.",
  ) {
    super(message);
    this.name = "ConsentRequiredError";
  }
}

export interface OboOptions {
  fetch?: typeof fetch;
  /** Tenant to request the token from (the user's `tid`); defaults to the app's home tenant. */
  tenantId?: string;
  now?: () => number;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 1000;
const cache = new Map<string, CachedToken>();
const OIDC_SCOPES = new Set(["openid", "profile", "email", "offline_access"]);
export const GRAPH_RESOURCE = "https://graph.microsoft.com";
/** Entra error codes that mean the person has to consent or step up: 65001 not granted, 65004 declined, 50076/50079 MFA. */
const CONSENT_CODES = [65001, 65004, 50076, 50079];

/** Bare Graph permission names ("Mail.ReadBasic") become fully qualified scopes; the result is sorted and de-duplicated. */
export function qualifyScopes(scopes: string[]): string[] {
  return [...new Set(scopes.map((s) => (s.includes("://") || OIDC_SCOPES.has(s) ? s : `${GRAPH_RESOURCE}/${s}`)))].sort();
}

function cacheKey(assertion: string, scopes: string[]): string {
  return createHash("sha256").update(assertion).update("\u0000").update(scopes.join(" ")).digest("hex");
}

function remember(key: string, value: CachedToken) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

/** Test hook. */
export function clearOboCache() {
  cache.clear();
}

/**
 * On-behalf-of flow (RFC 7523 jwt-bearer grant) against the Entra v2 token endpoint.
 *
 * Implemented directly over HTTPS because @azure/msal-node is not a dependency of this app;
 * it performs the same request as ConfidentialClientApplication.acquireTokenOnBehalfOf. The
 * confidential client authenticates with a managed-identity federated assertion (or, for local
 * development only, a client secret). Tokens are cached in memory per (user assertion, scopes)
 * until shortly before expiry and never leave the server.
 */
export function createOboTokenProvider(entra: EntraConfig, userAssertion: string, options: OboOptions = {}): TokenProvider {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const tenant = options.tenantId ?? entra.tenantId;
  return {
    async getToken(requested: string[]): Promise<string> {
      if (!entra.credential) throw new CredentialUnavailableError("No client credential is configured for the on-behalf-of flow.");
      const scopes = qualifyScopes(requested);
      const key = cacheKey(userAssertion, scopes);
      const hit = cache.get(key);
      if (hit && hit.expiresAt - 120_000 > now()) return hit.token;

      const body = new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        client_id: entra.clientId,
        ...(await clientAuthFields(entra.credential)),
        assertion: userAssertion,
        scope: scopes.join(" "),
        requested_token_use: "on_behalf_of",
      });
      const res = await doFetch(`${entra.authorityHost}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(20_000),
      });
      const json = (await res.json().catch(() => ({}))) as {
        access_token?: string;
        expires_in?: number;
        error?: string;
        suberror?: string;
        error_codes?: number[];
      };
      if (!res.ok || !json.access_token) {
        const codes = json.error_codes ?? [];
        if (
          json.error === "interaction_required" ||
          json.error === "consent_required" ||
          json.suberror === "consent_required" ||
          codes.some((c) => CONSENT_CODES.includes(c))
        ) {
          throw new ConsentRequiredError(scopes);
        }
        throw new Error(`On-behalf-of token request failed (${json.error ?? res.status}).`);
      }
      remember(key, { token: json.access_token, expiresAt: now() + (json.expires_in ?? 300) * 1000 });
      return json.access_token;
    },
  };
}
