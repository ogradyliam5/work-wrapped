import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { EntraConfig } from "../config";
import type { VerifiedClaims } from "../identity";

/**
 * Validates Microsoft Entra access tokens issued for the WorkWrapped API:
 * signature (tenant JWKS), issuer (v1 or v2 endpoint of an allowed tenant), audience,
 * expiry, `tid` allow-list, delegated `scp` containing the required scope, and an
 * optional calling-app allow-list. App-only tokens (no `scp`) are rejected.
 */
export interface EntraVerifierOptions {
  /** Override the key source (tests use a local JWKS). */
  jwks?: JWTVerifyGetKey;
  /** Allowed clock skew in seconds. */
  clockToleranceSeconds?: number;
}

export function entraIssuers(tenants: readonly string[]): string[] {
  return tenants.flatMap((tid) => [`https://login.microsoftonline.com/${tid}/v2.0`, `https://sts.windows.net/${tid}/`]);
}

export function createEntraTokenVerifier(config: EntraConfig, options: EntraVerifierOptions = {}): OAuthTokenVerifier {
  const jwksTenant = config.allowedTenants.length === 1 ? config.allowedTenants[0] : "common";
  const jwks = options.jwks ?? createRemoteJWKSet(new URL(`${config.authorityHost}/${jwksTenant}/discovery/v2.0/keys`));
  const issuers = entraIssuers(config.allowedTenants);
  const allowedTenants = new Set(config.allowedTenants);
  const allowedApps = new Set(config.allowedClientApps);

  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      let payload: JWTPayload;
      try {
        ({ payload } = await jwtVerify(token, jwks, {
          issuer: issuers,
          audience: config.audiences,
          algorithms: ["RS256"],
          clockTolerance: options.clockToleranceSeconds ?? 60,
          requiredClaims: ["exp", "iat", "tid", "oid"],
        }));
      } catch {
        // Deliberately generic: never echo token contents or validation internals.
        throw new InvalidTokenError("Invalid or expired access token");
      }

      const tid = typeof payload.tid === "string" ? payload.tid : "";
      const oid = typeof payload.oid === "string" ? payload.oid : "";
      if (!allowedTenants.has(tid)) throw new InvalidTokenError("Tenant not allowed");
      if (!oid) throw new InvalidTokenError("Token has no user object id");

      const scopes = typeof payload.scp === "string" ? payload.scp.split(" ").filter(Boolean) : [];
      if (!scopes.includes(config.requiredScope)) throw new InvalidTokenError("Token lacks the required delegated scope");

      const clientId = String(payload.azp ?? payload.appid ?? "");
      if (allowedApps.size > 0 && !allowedApps.has(clientId)) throw new InvalidTokenError("Client application not allowed");

      const claims: VerifiedClaims = { oid, tid, name: typeof payload.name === "string" ? payload.name : undefined };
      return {
        token,
        clientId,
        scopes,
        expiresAt: payload.exp,
        extra: { claims },
      };
    },
  };
}
