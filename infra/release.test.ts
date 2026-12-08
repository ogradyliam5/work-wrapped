import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkPinned, deployButtonTag, pinDeployButton, pinPackageUrl, releasePackageUrl, REPOSITORY } from "./release";

const bicep = readFileSync(new URL("./main.bicep", import.meta.url), "utf8");
const docs = readFileSync(new URL("../docs/deployment.md", import.meta.url), "utf8");
const mainJson = JSON.parse(readFileSync(new URL("./main.json", import.meta.url), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("release pins (scripts/prepare-release.ts)", () => {
  it("names a release's own package", () => {
    expect(releasePackageUrl("1.2.0")).toBe(`https://github.com/${REPOSITORY}/releases/download/v1.2.0/workwrapped-app.zip`);
    expect(() => releasePackageUrl("1.2")).toThrow(/version/);
  });

  it("pins the template's packageUrl default to the release, and does it again idempotently", () => {
    const pinned = pinPackageUrl(bicep, "1.2.0");
    expect(pinned).toContain(`param packageUrl string = '${releasePackageUrl("1.2.0")}'`);
    expect(pinned.replace(/param packageUrl string = '[^']*'/, "")).toBe(bicep.replace(/param packageUrl string = '[^']*'/, ""));
    expect(pinPackageUrl(pinned, "1.2.0")).toBe(pinned);
    expect(pinPackageUrl(pinned, "1.3.0")).toContain(releasePackageUrl("1.3.0"));
    expect(() => pinPackageUrl("param other string = 'x'", "1.2.0")).toThrow(/packageUrl/);
  });

  it("points the Deploy to Azure link at the release's tagged template and form", () => {
    const pinned = pinDeployButton(docs, "1.2.0");
    expect(deployButtonTag(pinned)).toBe("v1.2.0");
    expect(pinned).toContain(encodeURIComponent(`https://raw.githubusercontent.com/${REPOSITORY}/v1.2.0/infra/main.json`));
    expect(pinned).toContain(encodeURIComponent(`https://raw.githubusercontent.com/${REPOSITORY}/v1.2.0/infra/createUiDefinition.json`));
    expect(pinDeployButton(pinned, "1.2.0")).toBe(pinned);
    expect(() => pinDeployButton("# no button here", "1.2.0")).toThrow(/Deploy to Azure/);
  });

  it("checks a compiled template runs its own release's package", () => {
    const pinned = { parameters: { packageUrl: { defaultValue: releasePackageUrl("1.2.0") } } };
    expect(checkPinned(pinned, "v1.2.0")).toEqual([]);
    expect(checkPinned(pinned, "v1.3.0")[0]).toMatch(/packageUrl/);
    expect(checkPinned({ parameters: {} }, "v1.2.0")[0]).toMatch(/packageUrl/);
  });

  it("keeps the docs link on a release tag (never main) and the committed template on a release package", () => {
    expect(deployButtonTag(docs)).toMatch(/^v\d+\.\d+\.\d+$/);
    const url = mainJson.parameters.packageUrl.defaultValue as string;
    expect(url === `https://github.com/${REPOSITORY}/releases/latest/download/workwrapped-app.zip` || checkPinned(mainJson, deployButtonTag(docs)!).length === 0).toBe(true);
  });
});
