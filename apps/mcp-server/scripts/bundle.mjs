// Bundles the MCP server into a single ESM file for hosting (App Service / Container Apps).
// Layout mirrors the source tree so PLAYER_HTML_PATH (../dist/app/player.html) still resolves.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "deploy");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "src"), { recursive: true });
await build({
  entryPoints: [join(root, "src", "index.ts")],
  outfile: join(out, "src", "server.mjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  legalComments: "none",
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
cpSync(join(root, "dist", "app", "player.html"), join(out, "dist", "app", "player.html"));
writeFileSync(join(out, "package.json"), JSON.stringify({ name: "workwrapped-mcp", private: true, type: "module", scripts: { start: "node src/server.mjs" }, engines: { node: ">=22" } }, null, 2));
console.log("bundled ->", out);
