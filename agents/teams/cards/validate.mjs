// Validates the WorkWrapped Adaptive Cards: run with `node agents/teams/cards/validate.mjs`.
// Checks: JSON parses, AdaptiveCard v1.5, no Action.Execute, every ${token} has a sample value,
// and the card still parses with sample values substituted (no leftover tokens).
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
let failures = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".card.json"))) {
  const problems = [];
  const raw = readFileSync(join(dir, file), "utf8");
  const card = JSON.parse(raw);
  const sample = JSON.parse(readFileSync(join(dir, file.replace(".card.json", ".sample.json")), "utf8"));
  if (card.type !== "AdaptiveCard") problems.push("type is not AdaptiveCard");
  if (card.version !== "1.5") problems.push(`version ${card.version} (Teams supports 1.5)`);
  if (raw.includes("Action.Execute")) problems.push("uses Action.Execute");
  const tokens = [...new Set([...raw.matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]))];
  const missing = tokens.filter((t) => !(t in sample));
  if (missing.length) problems.push(`no sample value for ${missing.join(", ")}`);
  let rendered = raw;
  // Tokens sit inside JSON strings, so substitute JSON-escaped values (without the surrounding quotes).
  for (const [k, v] of Object.entries(sample)) rendered = rendered.split("${" + k + "}").join(JSON.stringify(String(v)).slice(1, -1));
  try { JSON.parse(rendered); } catch (e) { problems.push(`rendered JSON invalid: ${e.message}`); }
  if (/\$\{\w+\}/.test(rendered)) problems.push("leftover tokens after rendering");
  console.log(`${problems.length ? "FAIL" : "ok  "} ${file}${problems.length ? " - " + problems.join("; ") : ""}`);
  failures += problems.length ? 1 : 0;
}
process.exit(failures ? 1 : 0);
