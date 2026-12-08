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

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  suberror?: string;
  error_codes?: number[];
}

/** A token request failed in a way only the person can fix by signing in again (not a consent prompt). */
export class SignInExpiredError extends Error {
  constructor(message = "Your sign-in expired.") {
    super(message);
    this.name = "SignInExpiredError";
  }
}

const isConsentError = (json: TokenResponse) =>
  json.error === "consent_required" || json.suberror === "consent_required" || (json.error_codes ?? []).some((c) => CONSENT_CODES.includes(c));

/** POST to the tenant's v2 token endpoint with the confidential client's credential; raw JSON back. */
async function tokenRequest(entra: EntraConfig, tenant: string, fields: Record<string, string>, doFetch: typeof fetch): Promise<{ ok: boolean; status: number; json: TokenResponse }> {
  if (!entra.credential) throw new CredentialUnavailableError("No client credential is configured for the on-behalf-of flow.");
  const body = new URLSearchParams({ client_id: entra.clientId, ...(await clientAuthFields(entra.credential)), ...fields });
  const res = await doFetch(`${entra.authorityHost}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  return { ok: res.ok && !!json.access_token, status: res.status, json };
}

const oboFields = (userAssertion: string, scopes: string[]) => ({
  grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
  assertion: userAssertion,
  scope: scopes.join(" "),
  requested_token_use: "on_behalf_of",
});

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

      const { ok, status, json } = await tokenRequest(entra, tenant, oboFields(userAssertion, scopes), doFetch);
      if (!ok || !json.access_token) {
        if (json.error === "interaction_required" || isConsentError(json)) throw new ConsentRequiredError(scopes);
        throw new Error(`On-behalf-of token request failed (${json.error ?? status}).`);
      }
      remember(key, { token: json.access_token, expiresAt: now() + (json.expires_in ?? 300) * 1000 });
      return json.access_token;
    },
  };
}

export interface JobTokenProvider extends TokenProvider {
  /** True once a renewal was refused: the person has to sign in and start again. */
  readonly expired: boolean;
  /** Forget the tokens (the build ended). Later requests fail. */
  dispose(): void;
}

export interface JobTokenOptions extends OboOptions {
  /** Called once when the sign-in can no longer be renewed, so the build can stop at once. */
  onExpired?: () => void;
}

/**
 * Graph tokens for one server build, held in memory for the build's lifetime only (never in the
 * shared cache, never at rest). The first exchange is on-behalf-of the person's validated token and
 * asks for `offline_access`, so a build that outlives that token renews from the cached exchange with
 * the refresh-token grant (the request MSAL makes for silent renewal). A renewal Entra refuses with
 * invalid_grant or interaction_required ends the build: `SignInExpiredError`, `expired`, `onExpired`.
 * A consent refusal for a scope not yet granted stays a ConsentRequiredError, so a source without
 * permission is reported as such instead of failing the build.
 */
export function createJobTokenProvider(entra: EntraConfig, userAssertion: string, options: JobTokenOptions = {}): JobTokenProvider {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const tenant = options.tenantId ?? entra.tenantId;
  let current: { token: string; expiresAt: number; granted: Set<string> } | undefined;
  let refreshToken: string | undefined;
  let expired = false;
  let disposed = false;
  let inflight: Promise<string> | undefined;

  const expire = (): never => {
    if (!expired) {
      expired = true;
      current = undefined;
      refreshToken = undefined;
      options.onExpired?.();
    }
    throw new SignInExpiredError();
  };

  async function exchange(scopes: string[], requested: string[]): Promise<string> {
    const wanted = qualifyScopes([...scopes, "offline_access"]);
    const fields = refreshToken
      ? { grant_type: "refresh_token", refresh_token: refreshToken, scope: wanted.join(" ") }
      : oboFields(userAssertion, wanted);
    const { ok, json } = await tokenRequest(entra, tenant, fields, doFetch);
    if (disposed) throw new Error("This build has ended.");
    if (!ok || !json.access_token) {
      if (isConsentError(json)) throw new ConsentRequiredError(requested);
      if (json.error === "invalid_grant" || json.error === "interaction_required") expire();
      throw new Error(`Token request for the build failed (${json.error ?? "no token"}).`);
    }
    if (json.refresh_token) refreshToken = json.refresh_token;
    const granted = new Set(json.scope ? qualifyScopes(json.scope.split(" ").filter(Boolean)) : wanted);
    current = { token: json.access_token, expiresAt: now() + (json.expires_in ?? 300) * 1000, granted };
    return json.access_token;
  }

  return {
    get expired() {
      return expired;
    },
    dispose() {
      disposed = true;
      current = undefined;
      refreshToken = undefined;
    },
    async getToken(requested: string[]): Promise<string> {
      if (disposed) throw new Error("This build has ended.");
      if (expired) throw new SignInExpiredError();
      const scopes = qualifyScopes(requested);
      const fresh = current && current.expiresAt - 120_000 > now() ? current : undefined;
      if (fresh && scopes.every((s) => fresh.granted.has(s))) return fresh.token;
      // One request at a time: parallel readers share a renewal instead of racing the refresh token.
      while (inflight) await inflight.catch(() => undefined);
      const again = current && current.expiresAt - 120_000 > now() ? current : undefined;
      if (again && scopes.every((s) => again.granted.has(s))) return again.token;
      const union = again ? [...new Set([...again.granted, ...scopes])].filter((s) => s !== "offline_access") : scopes;
      inflight = exchange(union, scopes).finally(() => {
        inflight = undefined;
      });
      return inflight;
    },
  };
}

/** A consent error, directly or wrapped (for example by the Graph client's TokenAcquisitionError). */
export function asConsentError(err: unknown): ConsentRequiredError | undefined {
  for (let e: unknown = err, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    if (e instanceof ConsentRequiredError) return e;
  }
  return undefined;
}
