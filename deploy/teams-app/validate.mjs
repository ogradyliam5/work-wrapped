// Validates a filled Teams / Microsoft 365 app package against the JSON Schemas it declares.
//
//   node deploy/teams-app/validate.mjs <package folder or .zip>
//
// Checks manifest.json against its "$schema" (Microsoft 365 app manifest), and, when present, the
// declarative agent manifest and its plugin manifests against theirs. Schemas are downloaded from
// developer.microsoft.com (all are JSON Schema draft-04) and cached in the OS temp folder.
// Exit code 0 = valid, 1 = invalid, 2 = could not validate (usage, network).
import Ajv from "ajv-draft-04";
import addFormats from "ajv-formats";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ALLOWED_SCHEMA_HOST = "developer.microsoft.com";

function usage(message) {
  console.error(message);
  console.error("usage: node deploy/teams-app/validate.mjs <package folder or .zip>");
  process.exit(2);
}

function unzipToTemp(zipPath) {
  const dir = mkdtempSync(join(tmpdir(), "ww-teams-pkg-"));
  // tar (bsdtar) ships with Windows 10+, macOS and most Linux images and reads zip files.
  execFileSync("tar", ["-xf", zipPath, "-C", dir], { stdio: "inherit" });
  return dir;
}

async function loadSchema(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.hostname !== ALLOWED_SCHEMA_HOST) {
    throw new Error(`refusing to fetch schema from ${url} (only https://${ALLOWED_SCHEMA_HOST})`);
  }
  const cacheDir = join(tmpdir(), "workwrapped-schema-cache");
  mkdirSync(cacheDir, { recursive: true });
  const cached = join(cacheDir, createHash("sha256").update(url).digest("hex") + ".json");
  if (existsSync(cached) && Date.now() - statSync(cached).mtimeMs < 24 * 3600 * 1000) {
    return JSON.parse(readFileSync(cached, "utf8"));
  }
  const res = await fetch(url, { headers: { "User-Agent": "workwrapped-validate" } });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  const text = await res.text();
  const schema = JSON.parse(text);
  writeFileSync(cached, text);
  return schema;
}

function readJson(dir, file) {
  const path = join(dir, file);
  if (!existsSync(path)) throw new Error(`${file} is referenced but missing from the package`);
  // Strip a UTF-8 BOM if an editor added one; Teams rejects BOMs, so report it too.
  const raw = readFileSync(path, "utf8");
  if (raw.charCodeAt(0) === 0xfeff) throw new Error(`${file} starts with a UTF-8 byte order mark`);
  return JSON.parse(raw);
}

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const compiled = new Map();

async function check(dir, file) {
  const doc = readJson(dir, file);
  const url = doc.$schema;
  if (typeof url !== "string") throw new Error(`${file} has no $schema`);
  if (!compiled.has(url)) {
    const schema = await loadSchema(url);
    delete schema.$id;
    delete schema.id;
    compiled.set(url, ajv.compile(schema));
  }
  const validate = compiled.get(url);
  const ok = validate(doc);
  if (ok) console.log(`ok   ${file}  (${url})`);
  else {
    console.error(`FAIL ${file}  (${url})`);
    for (const e of validate.errors ?? []) console.error(`     ${e.instancePath || "/"} ${e.message}${e.params ? " " + JSON.stringify(e.params) : ""}`);
  }
  return { doc, ok };
}

async function main() {
  const target = process.argv[2];
  if (!target) usage("missing package path");
  const abs = resolve(target);
  if (!existsSync(abs)) usage(`not found: ${abs}`);
  const dir = statSync(abs).isDirectory() ? abs : unzipToTemp(abs);

  let allOk = true;
  const manifest = await check(dir, "manifest.json");
  allOk &&= manifest.ok;
  for (const icon of [manifest.doc.icons?.color, manifest.doc.icons?.outline]) {
    if (icon && !existsSync(join(dir, icon))) {
      console.error(`FAIL icon ${icon} is missing`);
      allOk = false;
    }
  }
  for (const ref of manifest.doc.copilotAgents?.declarativeAgents ?? []) {
    const agent = await check(dir, ref.file);
    allOk &&= agent.ok;
    for (const action of agent.doc.actions ?? []) {
      const plugin = await check(dir, action.file);
      allOk &&= plugin.ok;
    }
  }
  if (!allOk) process.exit(1);
  console.log("package is valid");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(2);
});
