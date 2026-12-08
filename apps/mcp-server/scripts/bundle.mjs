// Bundles the server into a single ESM file for hosting, with everything it serves beside it: this folder
// is the release package (workwrapped-app.zip) that App Service runs from (WEBSITE_RUN_FROM_PACKAGE).
//   src/server.mjs           the server (node src/server.mjs)
//   web/                     the built web app (apps/web/dist), served at /
//   teams-app/               the Teams app template, filled per request at /teams-app.zip
//   dist/app/player.html     the MCP App player (Copilot add-on)
// Layout mirrors the source tree so PLAYER_HTML_PATH (../dist/app/player.html) still resolves, and
// /teams-app.zip finds its template in ../teams-app (src/teams-app.ts).
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
// The web app, served from the same origin. Its settings come from /config.json, built by the server, so a
// config.json from a local build (and Static Web Apps' old config file) stays out of the package.
const webDist = join(root, "..", "web", "dist");
if (!existsSync(join(webDist, "index.html"))) throw new Error("apps/web/dist is missing: run 'pnpm --filter @workwrapped/web build' first.");
cpSync(webDist, join(out, "web"), { recursive: true, filter: (src) => !/[\\/](config|staticwebapp\.config)\.json$/.test(src) });
// The Teams / Microsoft 365 app template, filled per request from this deployment's settings.
const repo = join(root, "..", "..");
for (const file of ["manifest.template.json", "color.png", "outline.png"]) {
  cpSync(join(repo, "deploy", "teams-app", file), join(out, "teams-app", file));
}
for (const file of ["declarativeAgent.json", "ai-plugin.json"]) {
  cpSync(join(repo, "agents", "declarative-agent", "appPackage", file), join(out, "teams-app", "declarative-agent", file));
}
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
writeFileSync(join(out, "package.json"), JSON.stringify({ name: "workwrapped-app", version, private: true, type: "module", scripts: { start: "node src/server.mjs" }, engines: { node: ">=22" } }, null, 2));
for (const required of ["src/server.mjs", "dist/app/player.html", "web/index.html", "web/redirect.html", "web/privacy.html", "teams-app/manifest.template.json", "teams-app/color.png", "teams-app/outline.png", "teams-app/declarative-agent/declarativeAgent.json", "teams-app/declarative-agent/ai-plugin.json"]) {
  if (!existsSync(join(out, required))) throw new Error(`bundle is missing ${required}`);
}
console.log("bundled ->", out);
