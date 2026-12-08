/**
 * How the server proves its own identity to Entra ID when it exchanges a user's token
 * (on-behalf-of). Two options:
 *
 * - "managed-identity" (default in Azure): a user-assigned managed identity is registered as a
 *   federated identity credential on the app registration. The server asks the platform's
 *   identity endpoint for a token with audience `api://AzureADTokenExchange` and sends it as
 *   `client_assertion`. No secret exists anywhere.
 * - "secret": a client secret (local development against a real tenant only).
 *
 * Neither the assertion nor the secret is ever logged, returned from a tool or sent to the UI.
 */

export type ClientCredential =
  | { kind: "secret"; secret: string }
  | { kind: "assertion"; getAssertion: () => Promise<string> };

export const TOKEN_EXCHANGE_AUDIENCE = "api://AzureADTokenExchange";

/** Last outcome of a managed-identity assertion request (reported by /healthz; never the token). */
export const credentialStatus: { state: "unchecked" | "ok" | "failed"; checkedAt?: string; detail?: string } = { state: "unchecked" };

export class CredentialUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialUnavailableError";
  }
}

export interface ManagedIdentityOptions {
  /** Client id of the user-assigned managed identity. */
  clientId?: string;
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

interface CachedAssertion {
  token: string;
  expiresAt: number;
}

/** Token for `api://AzureADTokenExchange`: the federated assertion for on-behalf-of (its outcome is reported by /healthz). */
export function managedIdentityAssertion(options: ManagedIdentityOptions = {}): () => Promise<string> {
  return managedIdentityToken({ ...options, resource: TOKEN_EXCHANGE_AUDIENCE, reportStatus: true });
}

/**
 * Token for any Azure resource (for example `https://storage.azure.com/` for job progress in Table
 * storage) from the managed identity endpoint, cached until five minutes before it expires.
 * App Service and Container Apps expose IDENTITY_ENDPOINT + IDENTITY_HEADER (api-version
 * 2019-08-01); elsewhere we fall back to the Azure Instance Metadata Service.
 */
export function managedIdentityToken(options: ManagedIdentityOptions & { resource: string; reportStatus?: boolean }): () => Promise<string> {
  const resource = options.resource;
  const report = (patch: Partial<typeof credentialStatus>) => {
    if (options.reportStatus) Object.assign(credentialStatus, patch);
  };
  const doFetch = options.fetch ?? fetch;
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  let cached: CachedAssertion | undefined;
  let inflight: Promise<string> | undefined;

  async function request(): Promise<string> {
    const endpoint = env.IDENTITY_ENDPOINT;
    const header = env.IDENTITY_HEADER;
    let url: URL;
    const headers: Record<string, string> = {};
    if (endpoint && header) {
      url = new URL(endpoint);
      url.searchParams.set("api-version", "2019-08-01");
      url.searchParams.set("resource", resource);
      if (options.clientId) url.searchParams.set("client_id", options.clientId);
      headers["X-IDENTITY-HEADER"] = header;
    } else {
      url = new URL("http://169.254.169.254/metadata/identity/oauth2/token");
      url.searchParams.set("api-version", "2018-02-01");
      url.searchParams.set("resource", resource);
      if (options.clientId) url.searchParams.set("client_id", options.clientId);
      headers.Metadata = "true";
    }
    let res: Response;
    try {
      res = await doFetch(url, { headers, signal: AbortSignal.timeout(10_000) });
    } catch (err) {
      throw new CredentialUnavailableError(`Managed identity endpoint unreachable (${(err as Error).name}).`);
    }
    const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_on?: string | number; expires_in?: string | number };
    if (!res.ok || !json.access_token) throw new CredentialUnavailableError(`Managed identity token request failed (${res.status}).`);
    const expiresOn = Number(json.expires_on);
    const expiresAt = Number.isFinite(expiresOn) && expiresOn > 0 ? expiresOn * 1000 : now() + Number(json.expires_in ?? 3600) * 1000;
    cached = { token: json.access_token, expiresAt };
    report({ state: "ok", checkedAt: new Date(now()).toISOString(), detail: undefined });
    return json.access_token;
  }

  return async () => {
    if (cached && cached.expiresAt - 5 * 60_000 > now()) return cached.token;
    inflight ??= request()
      .catch((err: unknown) => {
        report({ state: "failed", checkedAt: new Date(now()).toISOString(), detail: err instanceof Error ? err.message : "unknown" });
        throw err;
      })
      .finally(() => {
        inflight = undefined;
      });
    return inflight;
  };
}

/** Form fields that authenticate the confidential client on a token request. */
export async function clientAuthFields(credential: ClientCredential): Promise<Record<string, string>> {
  if (credential.kind === "secret") return { client_secret: credential.secret };
  return {
    client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
    client_assertion: await credential.getAssertion(),
  };
}
