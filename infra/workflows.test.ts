import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workflow = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../.github/workflows/${name}`, import.meta.url)), "utf8");

describe("release.yml", () => {
  // The hosted service trusts a package because release.yml built and attested it (gh attestation verify
  // --signer-workflow). A tag such as @v4 can be moved to other code; a commit SHA can't.
  it("pins every action it runs to a full commit SHA", () => {
    const uses = [...workflow("release.yml").matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map((m) => m[1]!);
    expect(uses.length).toBeGreaterThan(0);
    for (const ref of uses) expect(ref, ref).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
  });

  // Each Bicep release compiles a little differently, so the runner's newest Bicep need not reproduce the
  // committed infra/main.json. The check compiles with the version that built it (its metadata._generator).
  it("compiles the template with the Bicep version recorded in infra/main.json before comparing", () => {
    const text = workflow("release.yml");
    const install = text.search(/az bicep install --version "v\$\{?\w+/);
    const build = text.indexOf("az bicep build");
    expect(text).toMatch(/_generator\.version/);
    expect(install, "az bicep install --version v<recorded version>").toBeGreaterThan(-1);
    expect(install).toBeLessThan(build);
    // In CI the Azure CLI otherwise prefers a bicep already on the PATH (GitHub's runners carry the newest).
    const fromPath = text.indexOf("az config set bicep.use_binary_from_path=false");
    expect(fromPath, "az config set bicep.use_binary_from_path=false").toBeGreaterThan(-1);
    expect(fromPath).toBeLessThan(build);
  });
});
