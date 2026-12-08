import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { loadOrCreateLinkKey } from "../link-key";
import { signExportToken, verifyExportToken } from "../links";

describe("the export-link key on disk", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ww-link-key-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("creates 32 random bytes once, readable only by the server, and reuses them", () => {
    const path = join(dir, "data", "link-secret");
    const first = loadOrCreateLinkKey(path);
    const raw = readFileSync(path);
    expect(raw.length).toBe(32);
    expect(first.length).toBeGreaterThanOrEqual(32);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(loadOrCreateLinkKey(path)).toBe(first);
    expect(readFileSync(path).equals(raw)).toBe(true);
  });

  it("gives different deployments different keys", () => {
    expect(loadOrCreateLinkKey(join(dir, "a"))).not.toBe(loadOrCreateLinkKey(join(dir, "b")));
  });

  it("keeps a key that is already there (a redeploy or another instance made it)", () => {
    const path = join(dir, "link-secret");
    writeFileSync(path, Buffer.alloc(32, 7));
    expect(loadOrCreateLinkKey(path)).toBe(Buffer.alloc(32, 7).toString("hex"));
  });

  it("refuses a key file that is too short rather than signing with it", () => {
    const path = join(dir, "link-secret");
    writeFileSync(path, Buffer.alloc(8, 1));
    expect(() => loadOrCreateLinkKey(path, { waitMs: 50 })).toThrow(/link-secret/);
  });

  it("is what an Entra deployment signs with when WW_LINK_SECRET is unset, so links survive a restart", () => {
    const env = {
      WW_AUTH: "entra",
      WW_STORE: "memory",
      WW_ENTRA_TENANT_ID: "aaaaaaaa-0000-0000-0000-000000000001",
      WW_ENTRA_CLIENT_ID: "cccccccc-0000-0000-0000-000000000003",
      WW_LINK_SECRET_FILE: join(dir, "data", "link-secret"),
    };
    const before = loadConfig(env);
    const { token } = signExportToken(before.linkSecret, { reportId: "rep_1", userId: "u1", ttlSeconds: 600 });
    const after = loadConfig(env); // the server restarted, or another instance started
    expect(after.linkSecret).toBe(before.linkSecret);
    expect(verifyExportToken(after.linkSecret, token, { userId: "u1" }).ok).toBe(true);
  });

  it("still prefers WW_LINK_SECRET when it is set, and writes no file", () => {
    const file = join(dir, "never", "link-secret");
    const config = loadConfig({ WW_AUTH: "entra", WW_STORE: "memory", WW_ENTRA_TENANT_ID: "t", WW_ENTRA_CLIENT_ID: "c", WW_LINK_SECRET: "x".repeat(40), WW_LINK_SECRET_FILE: file });
    expect(config.linkSecret).toBe("x".repeat(40));
    expect(() => statSync(file)).toThrow();
  });
});
