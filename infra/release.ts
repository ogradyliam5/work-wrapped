/**
 * Release pins: a release's template (infra/main.json at its tag) must run that release's package,
 * and the Cloud Shell installer command (and deploy/install.ps1's default tag) must point at that
 * release tag, never `main`.
 * Used by scripts/prepare-release.ts (before tagging) and the release workflow (to check).
 */
export const REPOSITORY = "ogradyliam5/work-wrapped";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;

function bare(version: string): string {
  const v = version.replace(/^v/, "");
  if (!SEMVER.test(v)) throw new Error(`Not a release version: ${version} (expected MAJOR.MINOR.PATCH, optionally -prerelease).`);
  return v;
}

export function releasePackageUrl(version: string, repository = REPOSITORY): string {
  return `https://github.com/${repository}/releases/download/v${bare(version)}/workwrapped-app.zip`;
}

export function installScriptUrl(version: string, repository = REPOSITORY): string {
  return `https://raw.githubusercontent.com/${repository}/v${bare(version)}/deploy/install.ps1`;
}

const PACKAGE_PARAM = /param packageUrl string = '[^']*'/;

/** infra/main.bicep with packageUrl's default set to the release's package. */
export function pinPackageUrl(bicep: string, version: string, repository = REPOSITORY): string {
  if (!PACKAGE_PARAM.test(bicep)) throw new Error("infra/main.bicep has no `param packageUrl string = '...'` line to pin.");
  return bicep.replace(PACKAGE_PARAM, `param packageUrl string = '${releasePackageUrl(version, repository)}'`);
}

const INSTALL_SCRIPT_URL = /https:\/\/raw\.githubusercontent\.com\/([^/\s)'"`]+\/[^/\s)'"`]+)\/([^/\s)'"`]+)\/deploy\/install\.ps1/;
const INSTALL_TAG_PARAM = /(\[string\]\s*\$Tag\s*=\s*")([^"]*)(")/;

/** The first release tag referenced by a Cloud Shell install.ps1 URL in markdown, e.g. "v1.0.1". */
export function cloudShellTag(markdown: string): string | undefined {
  return INSTALL_SCRIPT_URL.exec(markdown)?.[2];
}

/** Every release tag referenced by a Cloud Shell install.ps1 URL in text. */
export function cloudShellTags(text: string): string[] {
  return [...text.matchAll(new RegExp(INSTALL_SCRIPT_URL.source, "g"))].map((m) => m[2]!);
}

/** Markdown with every Cloud Shell install.ps1 URL moved to the release's tag. */
export function pinCloudShellCommand(markdown: string, version: string, repository = REPOSITORY): string {
  if (!INSTALL_SCRIPT_URL.test(markdown)) throw new Error("Document has no Cloud Shell install.ps1 link to pin.");
  return markdown.replace(new RegExp(INSTALL_SCRIPT_URL.source, "g"), installScriptUrl(version, repository));
}

/** The default release tag in deploy/install.ps1 (`[string] $Tag = "v1.0.1"`). */
export function installScriptTag(ps1: string): string | undefined {
  return INSTALL_TAG_PARAM.exec(ps1)?.[2];
}

/** deploy/install.ps1 with its default $Tag (and header examples) pinned to the release's tag. */
export function pinInstallScript(ps1: string, version: string, repository = REPOSITORY): string {
  if (!INSTALL_TAG_PARAM.test(ps1)) throw new Error('deploy/install.ps1 has no `[string] $Tag = "..."` parameter to pin.');
  const tag = `v${bare(version)}`;
  let updated = ps1.replace(INSTALL_TAG_PARAM, `$1${tag}$3`);
  if (INSTALL_SCRIPT_URL.test(updated)) {
    updated = updated.replace(new RegExp(INSTALL_SCRIPT_URL.source, "g"), installScriptUrl(version, repository));
  }
  return updated;
}

/** Problems that stop a release: the compiled template must default to this tag's package. */
export function checkPinned(template: { parameters?: Record<string, { defaultValue?: unknown }> }, tag: string, repository = REPOSITORY): string[] {
  const expected = releasePackageUrl(tag, repository);
  const actual = template.parameters?.packageUrl?.defaultValue;
  return actual === expected ? [] : [`infra/main.json packageUrl defaults to ${String(actual)}, not ${expected}. Run: pnpm release:prepare ${bare(tag)}`];
}
