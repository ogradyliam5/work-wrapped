// Prepares a release before it is tagged, so the tag's template runs the tag's own package:
//
//   pnpm release:prepare 1.2.0          sets the package versions (the Teams app version comes from the
//                                       server's), pins infra/main.bicep's packageUrl to the v1.2.0 release
//                                       asset, points the Deploy to Azure link in docs/deployment.md at the
//                                       v1.2.0 template and form, and recompiles infra/main.json (az bicep).
//   pnpm release:prepare --check v1.2.0 what the release workflow runs: fails unless that is all in place.
//
// Then commit, tag v1.2.0 and push the tag.
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkPinned, deployButtonTag, pinDeployButton, pinPackageUrl } from "../infra/release";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const at = (p: string) => join(root, p);
const PACKAGES = ["package.json", "apps/cli/package.json", "apps/mcp-server/package.json", "apps/web/package.json"];

const args = process.argv.slice(2);
if (args[0] === "--check") {
  const tag = args[1] ?? "";
  const version = tag.replace(/^v/, "");
  const problems = checkPinned(JSON.parse(readFileSync(at("infra/main.json"), "utf8")), tag);
  const serverVersion = (JSON.parse(readFileSync(at("apps/mcp-server/package.json"), "utf8")) as { version: string }).version;
  if (serverVersion !== version) problems.push(`apps/mcp-server/package.json is version ${serverVersion}, not ${version} (the Teams app version comes from it).`);
  const buttonTag = deployButtonTag(readFileSync(at("docs/deployment.md"), "utf8"));
  if (buttonTag !== `v${version}`) problems.push(`docs/deployment.md's Deploy to Azure link opens ${String(buttonTag)}, not v${version}.`);
  for (const p of problems) console.error(p);
  if (problems.length) {
    console.error(`Run 'pnpm release:prepare ${version}', commit, and tag again.`);
    process.exit(1);
  }
  console.log(`v${version}: the template, the Deploy to Azure link and the versions are pinned to this release.`);
} else {
  const version = (args[0] ?? "").replace(/^v/, "");
  if (!version) {
    console.error("usage: pnpm release:prepare <version>   e.g. 1.2.0");
    process.exit(2);
  }
  writeFileSync(at("infra/main.bicep"), pinPackageUrl(readFileSync(at("infra/main.bicep"), "utf8"), version));
  writeFileSync(at("docs/deployment.md"), pinDeployButton(readFileSync(at("docs/deployment.md"), "utf8"), version));
  for (const file of PACKAGES) {
    const text = readFileSync(at(file), "utf8");
    writeFileSync(at(file), text.replace(/"version": "[^"]*"/, `"version": "${version}"`));
  }
  try {
    // A command line rather than an argument list: az is az.cmd on Windows, which only runs through a shell.
    execSync(`az bicep build --file "${at("infra/main.bicep")}" --outfile "${at("infra/main.json")}"`, { stdio: "inherit" });
  } catch {
    console.error("Could not run 'az bicep build'; run 'pnpm infra:build' before committing.");
    process.exit(1);
  }
  console.log(`Prepared v${version}. Check the diff, commit, then: git tag v${version} && git push origin v${version}`);
}
