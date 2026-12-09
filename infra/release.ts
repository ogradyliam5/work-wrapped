/**
 * Release pins: a release's template (infra/main.json at its tag) must run that release's package,
 * and the Deploy to Azure link must open that tag's template and form, never `main`.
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

const PACKAGE_PARAM = /param packageUrl string = '[^']*'/;

/** infra/main.bicep with packageUrl's default set to the release's package. */
export function pinPackageUrl(bicep: string, version: string, repository = REPOSITORY): string {
  if (!PACKAGE_PARAM.test(bicep)) throw new Error("infra/main.bicep has no `param packageUrl string = '...'` line to pin.");
  return bicep.replace(PACKAGE_PARAM, `param packageUrl string = '${releasePackageUrl(version, repository)}'`);
}

const rawFile = (repository: string, tag: string, file: string) => encodeURIComponent(`https://raw.githubusercontent.com/${repository}/${tag}/infra/${file}`);
const BUTTON = /https:\/\/portal\.azure\.com\/#create\/Microsoft\.Template\/uri\/(https%3A%2F%2Fraw\.githubusercontent\.com%2F[^)\s]+?%2F([^%/)\s]+)%2Finfra%2Fmain\.json)\/createUIDefinitionUri\/(https%3A%2F%2Fraw\.githubusercontent\.com%2F[^)\s]+?%2Finfra%2FcreateUiDefinition\.json)/;

/** The release tag the Deploy to Azure link in docs/deployment.md opens, e.g. "v1.0.0". */
export function deployButtonTag(markdown: string): string | undefined {
  return BUTTON.exec(markdown)?.[2];
}

/** docs/deployment.md with the Deploy to Azure link (and the plain links under it) moved to the release's tag. */
export function pinDeployButton(markdown: string, version: string, repository = REPOSITORY): string {
  if (!BUTTON.test(markdown)) throw new Error("docs/deployment.md has no Deploy to Azure link to pin.");
  const tag = `v${bare(version)}`;
  return markdown.replace(
    new RegExp(BUTTON.source, "g"),
    `https://portal.azure.com/#create/Microsoft.Template/uri/${rawFile(repository, tag, "main.json")}/createUIDefinitionUri/${rawFile(repository, tag, "createUiDefinition.json")}`,
  );
}

/** Problems that stop a release: the compiled template must default to this tag's package. */
export function checkPinned(template: { parameters?: Record<string, { defaultValue?: unknown }> }, tag: string, repository = REPOSITORY): string[] {
  const expected = releasePackageUrl(tag, repository);
  const actual = template.parameters?.packageUrl?.defaultValue;
  return actual === expected ? [] : [`infra/main.json packageUrl defaults to ${String(actual)}, not ${expected}. Run: pnpm release:prepare ${bare(tag)}`];
}
