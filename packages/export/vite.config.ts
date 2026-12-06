import { existsSync, readFileSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

/**
 * Builds the portable player template as ONE self-contained HTML file:
 *   packages/export/dist/portable-template.html
 * The file keeps the __WW_SHARE_BUNDLE__ placeholder; renderPortableHtml() fills it.
 */
const here = fileURLToPath(new URL(".", import.meta.url));
const templateDir = resolve(here, "template");
const outDir = resolve(here, "dist");
const wrappedUiEntry = resolve(here, "../wrapped-ui/src/index.ts");

/** Rename the emitted index.html to its published name. */
function renameOutput(from: string, to: string): Plugin {
  return {
    name: "workwrapped:rename-output",
    apply: "build",
    enforce: "post",
    async writeBundle() {
      await rm(resolve(outDir, to), { force: true });
      await rename(resolve(outDir, from), resolve(outDir, to));
    },
  };
}

/**
 * Use the real @workwrapped/wrapped-ui only when its entry and every module it imports
 * relatively exist (it is developed in parallel); otherwise fall back. WW_UI_FALLBACK=1 forces it.
 */
function wrappedUiReady(entry: string): boolean {
  if (process.env.WW_UI_FALLBACK === "1" || !existsSync(entry)) return false;
  const src = readFileSync(entry, "utf8");
  const specs = [...src.matchAll(/(?:from|import)\s*["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1]!);
  const base = dirname(entry);
  return specs.every((spec) =>
    ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].some((ext) => existsSync(resolve(base, spec + ext))),
  );
}

const useFallbackPlayer = !wrappedUiReady(wrappedUiEntry);
if (useFallbackPlayer) {
  console.warn("[export] @workwrapped/wrapped-ui source not complete; building template with the fallback player.");
}

export default defineConfig({
  root: templateDir,
  base: "./",
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true }), renameOutput("index.html", "portable-template.html")],
  resolve: {
    alias: useFallbackPlayer ? { "@workwrapped/wrapped-ui": resolve(templateDir, "fallback-player.tsx") } : {},
  },
  build: {
    outDir,
    emptyOutDir: false,
    target: "es2022",
    cssCodeSplit: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    chunkSizeWarningLimit: 4096,
    rollupOptions: { input: resolve(templateDir, "index.html") },
  },
});
