import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";

/** Where an Azure deployment keeps its export-link key: App Service's /home is persistent and shared by every instance. */
export const DEFAULT_LINK_KEY_FILE = "/home/data/link-secret";

const KEY_BYTES = 32;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * The export-link signing key when WW_LINK_SECRET is unset: 32 random bytes in `path`, created once
 * (mode 0600) and reused, so links keep working across restarts, redeploys and instances, and no
 * template ever has to hold the key. Returned hex-encoded (64 characters).
 *
 * Two instances starting at once: only one creates the file (exclusive create); the other reads it,
 * waiting briefly for the creator to finish writing.
 */
export function loadOrCreateLinkKey(path: string, opts: { waitMs?: number } = {}): string {
  const waitMs = opts.waitMs ?? 2000;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let fd: number | undefined;
  try {
    fd = openSync(path, "wx", 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  if (fd !== undefined) {
    const key = randomBytes(KEY_BYTES);
    try {
      writeSync(fd, key);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return key.toString("hex");
  }
  const deadline = Date.now() + waitMs;
  for (;;) {
    const key = readFileSync(path);
    if (key.length >= KEY_BYTES) return key.subarray(0, KEY_BYTES).toString("hex");
    if (Date.now() >= deadline) throw new Error(`The export-link key file (link-secret) holds ${key.length} bytes, not ${KEY_BYTES}. Delete it to make a new key (existing links stop working), or set WW_LINK_SECRET.`);
    sleepSync(50);
  }
}
