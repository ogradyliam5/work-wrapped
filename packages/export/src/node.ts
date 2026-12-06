import type { ShareBundle } from "@workwrapped/schema";
import { renderPortableHtml } from "./portable";

// Built by `pnpm --filter @workwrapped/export build:template`. Kept as a non-literal so browser
// bundlers that import this package don't try to treat it as an asset reference.
const TEMPLATE_RELATIVE = ["..", "dist", "portable-template.html"].join("/");

/** Absolute path of the built portable template shipped with this package. */
export async function defaultTemplatePath(): Promise<string> {
  const { fileURLToPath } = await import("node:url");
  return fileURLToPath(new URL(TEMPLATE_RELATIVE, import.meta.url));
}

/**
 * Node-only helper: render the bundle into the portable template and write it to `outPath`.
 * Node built-ins are imported lazily so browser bundles that import this package never load them.
 * Returns the path written.
 */
export async function exportPortableHtmlFile(bundle: ShareBundle, outPath: string, templatePath?: string): Promise<string> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const template = templatePath ?? (await defaultTemplatePath());
  let templateHtml: string;
  try {
    templateHtml = await fs.readFile(template, "utf8");
  } catch (cause) {
    throw new Error(`Portable template not found at ${template}. Run "pnpm --filter @workwrapped/export build:template" first.`, { cause });
  }
  const html = renderPortableHtml(bundle, templateHtml);
  await fs.mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
  await fs.writeFile(outPath, html, "utf8");
  return outPath;
}
