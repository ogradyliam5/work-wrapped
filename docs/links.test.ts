import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cloudShellTag, deployButtonTag, installScriptTag } from "../infra/release";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function markdownIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return markdownIn(path);
    return name.endsWith(".md") ? [path] : [];
  });
}

/** The prose of a markdown file: fenced code blocks and inline code removed (links there are examples). */
function prose(markdown: string): string {
  return markdown.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/`[^`\n]*`/g, "");
}

/** Every link and image target in a markdown file: [text](target), ![alt](target), href="..." and src="...". */
export function linkTargets(markdown: string): string[] {
  const text = prose(markdown);
  const targets: string[] = [];
  for (const m of text.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) targets.push(m[1]!);
  for (const m of text.matchAll(/\b(?:href|src)="([^"]+)"/g)) targets.push(m[1]!);
  return targets;
}

/** GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens, repeats numbered. */
export function headingAnchors(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const anchors = new Set<string>();
  for (const m of prose(markdown).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const base = m[1]!
      .replace(/<[^>]+>/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s/g, "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    anchors.add(n === 0 ? base : `${base}-${n}`);
  }
  return anchors;
}

const external = (target: string) => /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//");

/** README and the other root documents (CONTRIBUTING, SECURITY, SUPPORT...), and everything under docs/. */
const files = [...readdirSync(repo).filter((n) => n.endsWith(".md")).map((n) => join(repo, n)), ...markdownIn(join(repo, "docs"))];

describe("links in the README and docs", () => {
  it("finds the markdown files", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(linkTargets("See [a](b.md#c), ![d](e.png) and <img src=\"f.gif\">; `[no](g.md)`.")).toEqual(["b.md#c", "e.png", "f.gif"]);
    expect(headingAnchors("## The Copilot add-on (optional)\n## Option A: Deploy to Azure (one click)\n## Same\n## Same")).toEqual(new Set(["the-copilot-add-on-optional", "option-a-deploy-to-azure-one-click", "same", "same-1"]));
  });

  it.each(files.map((f) => [relative(repo, f).replace(/\\/g, "/"), f] as const))("%s: every relative link, image and anchor resolves", (_name, file) => {
    const markdown = readFileSync(file, "utf8");
    const broken: string[] = [];
    for (const target of linkTargets(markdown)) {
      if (external(target)) continue;
      const [pathPart = "", anchor] = target.split("#") as [string, string | undefined];
      const path = decodeURIComponent(pathPart.split("?")[0]!);
      const resolved = path ? resolve(dirname(file), path) : file;
      if (!existsSync(resolved)) {
        broken.push(`${target}: no such file`);
        continue;
      }
      if (anchor && resolved.endsWith(".md") && !headingAnchors(readFileSync(resolved, "utf8")).has(anchor.toLowerCase())) broken.push(`${target}: no such heading`);
    }
    expect(broken).toEqual([]);
  });

  it("the README's Deploy to Azure button and Cloud Shell command match the deployment guide and install.ps1", () => {
    const readmeText = readFileSync(join(repo, "README.md"), "utf8");
    const deployText = readFileSync(join(repo, "docs", "deployment.md"), "utf8");
    const tag = deployButtonTag(readmeText);
    expect(tag).toMatch(/^v\d+\.\d+\.\d+/);
    expect(tag).toBe(deployButtonTag(deployText));
    expect(tag).toBe(cloudShellTag(readmeText));
    expect(tag).toBe(cloudShellTag(deployText));
    expect(tag).toBe(installScriptTag(readFileSync(join(repo, "deploy", "install.ps1"), "utf8")));
  });
});
