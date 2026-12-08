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
});
