import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkPinned,
  checkPortalPinned,
  cloudShellTag,
  cloudShellTags,
  deployButtonTag,
  installScriptTag,
  installScriptUrl,
  pinCloudShellCommand,
  pinDeployButton,
  pinInstallScript,
  pinPackageUrl,
  pinPortalBicep,
  releasePackageUrl,
  REPOSITORY,
} from "./release";

const bicep = readFileSync(new URL("./main.bicep", import.meta.url), "utf8");
const portalBicep = readFileSync(new URL("./portal.bicep", import.meta.url), "utf8");
const docs = readFileSync(new URL("../docs/deployment.md", import.meta.url), "utf8");
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const installer = readFileSync(new URL("../deploy/install.ps1", import.meta.url), "utf8");
const mainJson = JSON.parse(readFileSync(new URL("./main.json", import.meta.url), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const portalJson = JSON.parse(readFileSync(new URL("./portal.json", import.meta.url), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("release pins (scripts/prepare-release.ts)", () => {
  it("names a release's own package and install script", () => {
    expect(releasePackageUrl("1.2.0")).toBe(`https://github.com/${REPOSITORY}/releases/download/v1.2.0/workwrapped-app.zip`);
    expect(installScriptUrl("1.2.0")).toBe(`https://raw.githubusercontent.com/${REPOSITORY}/v1.2.0/deploy/install.ps1`);
    expect(() => releasePackageUrl("1.2")).toThrow(/version/);
    expect(() => installScriptUrl("1.2")).toThrow(/version/);
  });

  it("pins the template's packageUrl default to the release, and does it again idempotently", () => {
    const pinned = pinPackageUrl(bicep, "1.2.0");
    expect(pinned).toContain(`param packageUrl string = '${releasePackageUrl("1.2.0")}'`);
    expect(pinned.replace(/param packageUrl string = '[^']*'/, "")).toBe(bicep.replace(/param packageUrl string = '[^']*'/, ""));
    expect(pinPackageUrl(pinned, "1.2.0")).toBe(pinned);
    expect(pinPackageUrl(pinned, "1.3.0")).toContain(releasePackageUrl("1.3.0"));
    expect(() => pinPackageUrl("param other string = 'x'", "1.2.0")).toThrow(/packageUrl/);
  });

  it("pins infra/portal.bicep's packageUrl and installScriptUrl to the release", () => {
    const pinned = pinPortalBicep(portalBicep, "1.2.0");
    expect(pinned).toContain(`param packageUrl string = '${releasePackageUrl("1.2.0")}'`);
    expect(pinned).toContain(`var installScriptUrl = '${installScriptUrl("1.2.0")}'`);
    expect(pinPortalBicep(pinned, "1.2.0")).toBe(pinned);
    expect(() => pinPortalBicep("param packageUrl string = 'x'", "1.2.0")).toThrow(/installScriptUrl/);
  });

  it("points the Deploy to Azure link at the release's tagged portal.json and form", () => {
    const pinned = pinDeployButton(docs, "1.2.0");
    expect(deployButtonTag(pinned)).toBe("v1.2.0");
    expect(pinned).toContain(encodeURIComponent(`https://raw.githubusercontent.com/${REPOSITORY}/v1.2.0/infra/portal.json`));
    expect(pinned).toContain(encodeURIComponent(`https://raw.githubusercontent.com/${REPOSITORY}/v1.2.0/infra/createUiDefinition.json`));
    expect(pinDeployButton(pinned, "1.2.0")).toBe(pinned);
    expect(() => pinDeployButton("# no button here", "1.2.0")).toThrow(/Deploy to Azure/);
  });

  it("pins the Cloud Shell install.ps1 command in docs to the release's tag", () => {
    const sample = "Run `irm https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.0.0/deploy/install.ps1 | iex` or `& ([scriptblock]::Create((irm https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.0.0/deploy/install.ps1))) -Tier team`.";
    const pinned = pinCloudShellCommand(sample, "1.2.0");
    expect(cloudShellTag(pinned)).toBe("v1.2.0");
    expect(cloudShellTags(pinned)).toEqual(["v1.2.0", "v1.2.0"]);
    expect(pinned).toContain(installScriptUrl("1.2.0"));
    expect(pinCloudShellCommand(pinned, "1.2.0")).toBe(pinned);
    expect(() => pinCloudShellCommand("# no Cloud Shell command here", "1.2.0")).toThrow(/Cloud Shell/);
  });

  it("pins deploy/install.ps1's default $Tag and header examples to the release's tag", () => {
    const pinned = pinInstallScript(installer, "1.2.0");
    expect(installScriptTag(pinned)).toBe("v1.2.0");
    expect(cloudShellTags(pinned).every((t) => t === "v1.2.0")).toBe(true);
    expect(pinInstallScript(pinned, "1.2.0")).toBe(pinned);
    expect(() => pinInstallScript("# no Tag parameter", "1.2.0")).toThrow(/\$Tag/);
  });

  it("checks compiled main.json and portal.json run their own release's package and installer", () => {
    const pinned = { parameters: { packageUrl: { defaultValue: releasePackageUrl("1.2.0") } } };
    expect(checkPinned(pinned, "v1.2.0")).toEqual([]);
    expect(checkPinned(pinned, "v1.3.0")[0]).toMatch(/packageUrl/);
    expect(checkPinned({ parameters: {} }, "v1.2.0")[0]).toMatch(/packageUrl/);

    const portalPinned = {
      parameters: { packageUrl: { defaultValue: releasePackageUrl("1.2.0") } },
      variables: { installScriptUrl: installScriptUrl("1.2.0") },
    };
    expect(checkPortalPinned(portalPinned, "v1.2.0")).toEqual([]);
    expect(checkPortalPinned(portalPinned, "v1.3.0")).toHaveLength(2);
  });

  it("keeps the Deploy to Azure button, Cloud Shell command, install.ps1 and both templates on the same release tag (never main)", () => {
    const docsTag = deployButtonTag(docs);
    expect(docsTag).toMatch(/^v\d+\.\d+\.\d+$/);
    expect(deployButtonTag(readme)).toBe(docsTag);
    expect(cloudShellTag(docs)).toBe(docsTag);
    expect(cloudShellTags(docs).every((t) => t === docsTag)).toBe(true);
    expect(cloudShellTag(readme)).toBe(docsTag);
    expect(cloudShellTags(readme).every((t) => t === docsTag)).toBe(true);
    expect(installScriptTag(installer)).toBe(docsTag);
    expect(cloudShellTags(installer).every((t) => t === docsTag)).toBe(true);
    const url = mainJson.parameters.packageUrl.defaultValue as string;
    expect(url === `https://github.com/${REPOSITORY}/releases/latest/download/workwrapped-app.zip` || checkPinned(mainJson, docsTag!).length === 0).toBe(true);
    expect(checkPortalPinned(portalJson, docsTag!)).toEqual([]);
  });
});
