import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { ServerConfig } from "./config";

/**
 * The caller, as resolved server-side for every tool call. Tools never accept a user id
 * from their arguments; isolation follows from this object alone.
 */
export interface Identity {
  /** Stable per-user key: Entra `oid` in production, a fixed id in dev. */
  userId: string;
  tenantId?: string;
  displayName?: string;
  source: "dev" | "entra";
  /**
   * The validated inbound bearer token (Entra only), used solely as the OBO user assertion.
   * Never serialised into tool results or the UI resource.
   */
  accessToken?: string;
}

/** Key for per-person server-side state (jobs): tenant + object id, from the validated token. Never from tool arguments. */
export function identityKey(identity: Pick<Identity, "userId" | "tenantId">): string {
  return `${identity.tenantId ?? "dev"}:${identity.userId}`;
}

export class AuthenticationError extends Error {
  constructor(message = "Not signed in. Sign in to WorkWrapped and try again.") {
    super(message);
    this.name = "AuthenticationError";
  }
}

export type IdentityResolver = (authInfo: AuthInfo | undefined) => Identity;

/** Claims stashed on AuthInfo.extra by the Entra verifier. */
export interface VerifiedClaims {
  oid: string;
  tid: string;
  name?: string;
}

export function isVerifiedClaims(value: unknown): value is VerifiedClaims {
  const v = value as Partial<VerifiedClaims> | undefined;
  return !!v && typeof v.oid === "string" && v.oid.length > 0 && typeof v.tid === "string";
}

export function createIdentityResolver(config: Pick<ServerConfig, "auth" | "devUser">): IdentityResolver {
  if (config.auth === "dev") {
    return () => ({ userId: config.devUser.id, displayName: config.devUser.displayName, source: "dev" });
  }
  return (authInfo) => {
    const claims = authInfo?.extra?.claims;
    if (!authInfo || !isVerifiedClaims(claims)) throw new AuthenticationError();
    return {
      userId: claims.oid,
      tenantId: claims.tid,
      displayName: claims.name,
      source: "entra",
      accessToken: authInfo.token,
    };
  };
}
