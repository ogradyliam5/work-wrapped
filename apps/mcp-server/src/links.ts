import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Deep links into the WorkWrapped web app and short-lived signed export links.
 *
 * Web-app routes used here (hash router, so nothing after `#` reaches any server log):
 *   #/                     home
 *   #/report/{reportId}    authenticated report view (optionally ?slide={slideId})
 *   #/generate             generate a new Wrapped in the browser under the user's identity
 *   #/export/{reportId}?t= export page; `t` is a signed, expiring export token
 *   #/settings             preferences and data controls
 *   #/connect?scopes=      grant WorkWrapped the listed Microsoft Graph permissions (space-separated)
 */
export function webLinks(webOrigin: string) {
  const base = webOrigin.replace(/\/+$/, "");
  const enc = encodeURIComponent;
  return {
    home: () => `${base}/#/`,
    report: (reportId: string, slideId?: string) =>
      `${base}/#/report/${enc(reportId)}${slideId ? `?slide=${enc(slideId)}` : ""}`,
    generate: (year?: number) => {
      const q = new URLSearchParams();
      if (year) q.set("year", String(year));
      const qs = q.toString();
      return `${base}/#/generate${qs ? `?${qs}` : ""}`;
    },
    export: (reportId: string, token: string) => `${base}/#/export/${enc(reportId)}?t=${enc(token)}`,
    settings: () => `${base}/#/settings`,
    connect: (scopes: readonly string[]) => `${base}/#/connect?scopes=${enc(scopes.join(" "))}`,
  };
}

/** Payload of an export token. Contains no personal data: the user is bound by a keyed hash. */
export interface ExportTokenPayload {
  v: 1;
  /** Report id. */
  r: string;
  /** Keyed hash of the user id (HMAC), so the verifier can bind the link to the signed-in user. */
  u: string;
  /** Selected slide ids (absent = let the user choose on the export page). */
  s?: string[];
  /** Issued-at / expiry, seconds since epoch. */
  iat: number;
  exp: number;
  /** Nonce. */
  n: string;
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString("base64url");

function sign(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function userBinding(secret: string, userId: string): string {
  return createHmac("sha256", secret).update(`user:${userId}`).digest("base64url").slice(0, 22);
}

export interface SignExportOptions {
  reportId: string;
  userId: string;
  slideIds?: string[];
  ttlSeconds: number;
  now?: number;
}

export function signExportToken(secret: string, opts: SignExportOptions): { token: string; expiresAt: string; payload: ExportTokenPayload } {
  if (!secret) throw new Error("Export link secret is not configured.");
  const iat = Math.floor((opts.now ?? Date.now()) / 1000);
  const payload: ExportTokenPayload = {
    v: 1,
    r: opts.reportId,
    u: userBinding(secret, opts.userId),
    ...(opts.slideIds && opts.slideIds.length ? { s: opts.slideIds } : {}),
    iat,
    exp: iat + opts.ttlSeconds,
    n: randomBytes(9).toString("base64url"),
  };
  const body = b64url(JSON.stringify(payload));
  return { token: `${body}.${sign(secret, body)}`, expiresAt: new Date(payload.exp * 1000).toISOString(), payload };
}

export type VerifyResult =
  | { ok: true; payload: ExportTokenPayload }
  | { ok: false; reason: "malformed" | "bad-signature" | "expired" | "wrong-user" | "wrong-report" };

/** Verify signature, expiry and (optionally) user/report binding. Constant-time signature check. */
export function verifyExportToken(
  secret: string,
  token: string,
  expect: { userId?: string; reportId?: string; now?: number } = {},
): VerifyResult {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  const [body, sig] = parts as [string, string];
  const expected = Buffer.from(sign(secret, body));
  const actual = Buffer.from(sig);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return { ok: false, reason: "bad-signature" };
  let payload: ExportTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ExportTokenPayload;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (payload.v !== 1 || typeof payload.r !== "string" || typeof payload.exp !== "number") return { ok: false, reason: "malformed" };
  const nowSec = Math.floor((expect.now ?? Date.now()) / 1000);
  if (payload.exp <= nowSec) return { ok: false, reason: "expired" };
  if (expect.reportId !== undefined && payload.r !== expect.reportId) return { ok: false, reason: "wrong-report" };
  if (expect.userId !== undefined && payload.u !== userBinding(secret, expect.userId)) return { ok: false, reason: "wrong-user" };
  return { ok: true, payload };
}
