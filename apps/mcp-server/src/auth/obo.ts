import { createHash } from "node:crypto";
import type { EntraConfig } from "../config";

/** Same shape as @workwrapped/graph's TokenProvider. */
export interface TokenProvider {
  getToken(scopes: string[]): Promise<string>;
}

/** Downstream consent or step-up is needed; the HTTP layer answers 401 so Copilot re-prompts sign-in. */
export class ConsentRequiredError extends Error {
  constructor(message = "Additional consent is required to access your WorkWrapped ledger.") {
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

function cacheKey(assertion: string, scopes: string[]): string {
  return createHash("sha256").update(assertion).update("\u0000").update([...scopes].sort().join(" ")).digest("hex");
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
 * it performs the same request as ConfidentialClientApplication.acquireTokenOnBehalfOf.
 * Tokens are cached in memory per (user assertion, scopes) until shortly before expiry and
 * never leave the server.
 */
export function createOboTokenProvider(entra: EntraConfig, userAssertion: string, options: OboOptions = {}): TokenProvider {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const tenant = options.tenantId ?? entra.tenantId;
  return {
    async getToken(scopes: string[]): Promise<string> {
      if (!entra.clientSecret) throw new Error("WW_ENTRA_CLIENT_SECRET is required for the on-behalf-of flow.");
      const key = cacheKey(userAssertion, scopes);
      const hit = cache.get(key);
      if (hit && hit.expiresAt - 120_000 > now()) return hit.token;

      const body = new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        client_id: entra.clientId,
        client_secret: entra.clientSecret,
        assertion: userAssertion,
        scope: scopes.join(" "),
        requested_token_use: "on_behalf_of",
      });
      const res = await doFetch(`${entra.authorityHost}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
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
        if (json.error === "interaction_required" || json.suberror === "consent_required" || codes.includes(65001)) {
          throw new ConsentRequiredError();
        }
        throw new Error(`On-behalf-of token request failed (${json.error ?? res.status}).`);
      }
      remember(key, { token: json.access_token, expiresAt: now() + (json.expires_in ?? 300) * 1000 });
      return json.access_token;
    },
  };
}
