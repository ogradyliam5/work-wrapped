// Prepares a release before it is tagged, so the tag's templates run the tag's own package:
//
//   pnpm release:prepare 1.2.0          sets the package versions (the Teams app version comes from the
//                                       server's), pins infra/main.bicep and infra/portal.bicep to the v1.2.0
//                                       release asset and installer script, pins deploy/install.ps1's default
//                                       $Tag, pins the Deploy to Azure buttons and Cloud Shell commands in
//                                       README.md and docs/deployment.md (and any `git checkout` examples) to
//                                       v1.2.0, and recompiles infra/main.json and infra/portal.json (az bicep).
//   pnpm release:prepare --check v1.2.0 what the release workflow runs: fails unless that is all in place.
//
// Then commit, tag v1.2.0 and push the tag.
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkPinned,
  checkPortalPinned,
  cloudShellTags,
  deployButtonTag,
  installScriptTag,
  pinCloudShellCommand,
  pinDeployButton,
  pinInstallScript,
  pinPackageUrl,
  pinPortalBicep,
} from "../infra/release";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const at = (p: string) => join(root, p);
/** Documents with a Deploy to Azure button and Cloud Shell install.ps1 command that must point at the release tag. */
const RELEASE_DOCS = ["docs/deployment.md", "README.md"];
/** Docs with a manual `git checkout <tag>` example. */
const CHECKOUT = /git checkout v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g;
const PACKAGES = ["package.json", "apps/cli/package.json", "apps/mcp-server/package.json", "apps/web/package.json"];

const args = process.argv.slice(2);
if (args[0] === "--check") {
  const tag = args[1] ?? "";
  const version = tag.replace(/^v/, "");
  const expectedTag = `v${version}`;
  const problems = [
    ...checkPinned(JSON.parse(readFileSync(at("infra/main.json"), "utf8")), tag),
    ...checkPortalPinned(JSON.parse(readFileSync(at("infra/portal.json"), "utf8")), tag),
  ];
  const serverVersion = (JSON.parse(readFileSync(at("apps/mcp-server/package.json"), "utf8")) as { version: string }).version;
  if (serverVersion !== version) problems.push(`apps/mcp-server/package.json is version ${serverVersion}, not ${version} (the Teams app version comes from it).`);

  const installer = readFileSync(at("deploy/install.ps1"), "utf8");
  const scriptTag = installScriptTag(installer);
  if (scriptTag !== expectedTag) problems.push(`deploy/install.ps1 defaults $Tag to ${String(scriptTag)}, not ${expectedTag}.`);
  for (const urlTag of cloudShellTags(installer)) {
    if (urlTag !== expectedTag) problems.push(`deploy/install.ps1's example command references ${urlTag}, not ${expectedTag}.`);
  }

  for (const doc of RELEASE_DOCS) {
    const text = readFileSync(at(doc), "utf8");
    const buttonTag = deployButtonTag(text);
    if (buttonTag !== expectedTag) problems.push(`${doc}'s Deploy to Azure link opens ${String(buttonTag)}, not ${expectedTag}.`);
    const tags = cloudShellTags(text);
    if (tags.length === 0) problems.push(`${doc} has no Cloud Shell install.ps1 command.`);
    for (const found of tags) {
      if (found !== expectedTag) problems.push(`${doc}'s Cloud Shell command runs ${found}, not ${expectedTag}.`);
    }
    for (const checkout of text.match(CHECKOUT) ?? []) {
      if (checkout !== `git checkout ${expectedTag}`) problems.push(`${doc}'s Cloud Shell block runs "${checkout}", not "git checkout ${expectedTag}".`);
    }
  }
  for (const p of problems) console.error(p);
  if (problems.length) {
    console.error(`Run 'pnpm release:prepare ${version}', commit, and tag again.`);
    process.exit(1);
  }
  console.log(`${expectedTag}: the templates, Deploy to Azure link, Cloud Shell command, installer script and versions are pinned to this release.`);
} else {
  const version = (args[0] ?? "").replace(/^v/, "");
  if (!version) {
    console.error("usage: pnpm release:prepare <version>   e.g. 1.2.0");
    process.exit(2);
  }
  const expectedTag = `v${version}`;
  writeFileSync(at("infra/main.bicep"), pinPackageUrl(readFileSync(at("infra/main.bicep"), "utf8"), version));
  writeFileSync(at("infra/portal.bicep"), pinPortalBicep(readFileSync(at("infra/portal.bicep"), "utf8"), version));
  writeFileSync(at("deploy/install.ps1"), pinInstallScript(readFileSync(at("deploy/install.ps1"), "utf8"), version));
  for (const doc of RELEASE_DOCS) {
    const pinned = pinCloudShellCommand(pinDeployButton(readFileSync(at(doc), "utf8"), version), version).replace(CHECKOUT, `git checkout ${expectedTag}`);
    writeFileSync(at(doc), pinned);
  }
  for (const file of PACKAGES) {
    const text = readFileSync(at(file), "utf8");
    writeFileSync(at(file), text.replace(/"version": "[^"]*"/, `"version": "${version}"`));
  }
  try {
    // A command line rather than an argument list: az is az.cmd on Windows, which only runs through a shell.
    execSync(`az bicep build --file "${at("infra/main.bicep")}" --outfile "${at("infra/main.json")}"`, { stdio: "inherit" });
    execSync(`az bicep build --file "${at("infra/portal.bicep")}" --outfile "${at("infra/portal.json")}"`, { stdio: "inherit" });
  } catch {
    console.error("Could not run 'az bicep build'; run 'pnpm infra:build' before committing.");
    process.exit(1);
  }
  console.log(`Prepared ${expectedTag}. Check the diff, commit, then: git tag ${expectedTag} && git push origin ${expectedTag}`);
}
