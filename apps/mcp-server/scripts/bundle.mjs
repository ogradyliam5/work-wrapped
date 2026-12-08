// Bundles the MCP server into a single ESM file for hosting (App Service / Container Apps).
// Layout mirrors the source tree so PLAYER_HTML_PATH (../dist/app/player.html) still resolves, and
// /teams-app.zip finds its template in ../teams-app (src/teams-app.ts).
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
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
// The Teams / Microsoft 365 app template, filled per request from this deployment's settings.
const repo = join(root, "..", "..");
for (const file of ["manifest.template.json", "color.png", "outline.png"]) {
  cpSync(join(repo, "deploy", "teams-app", file), join(out, "teams-app", file));
}
for (const file of ["declarativeAgent.json", "ai-plugin.json"]) {
  cpSync(join(repo, "agents", "declarative-agent", "appPackage", file), join(out, "teams-app", "declarative-agent", file));
}
writeFileSync(join(out, "package.json"), JSON.stringify({ name: "workwrapped-mcp", private: true, type: "module", scripts: { start: "node src/server.mjs" }, engines: { node: ">=22" } }, null, 2));
for (const required of ["src/server.mjs", "dist/app/player.html", "teams-app/manifest.template.json", "teams-app/color.png", "teams-app/outline.png", "teams-app/declarative-agent/declarativeAgent.json", "teams-app/declarative-agent/ai-plugin.json"]) {
  if (!existsSync(join(out, required))) throw new Error(`bundle is missing ${required}`);
}
console.log("bundled ->", out);
