import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/**
 * The MCP App player UI: a single self-contained HTML file built by
 * `pnpm --filter @workwrapped/mcp-server build:app` into dist/app/player.html.
 * It contains no configuration, tokens or user data; it receives data only through
 * tool results and callServerTool.
 */
export const PLAYER_HTML_PATH = fileURLToPath(new URL(["..", "dist", "app", "player.html"].join("/"), import.meta.url));

/** CSP needs: none. Everything (scripts, styles, fonts) is inlined into the HTML. */
export const PLAYER_CSP = { connectDomains: [] as string[], resourceDomains: [] as string[] };

const NOT_BUILT_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>WorkWrapped</title></head>
<body style="font-family:system-ui,sans-serif;padding:24px">
<p><strong>WorkWrapped player isn't built.</strong> Run <code>pnpm --filter @workwrapped/mcp-server build:app</code> on the server. The text answer in the chat contains a link to open your WorkWrapped in the web app.</p>
</body></html>`;

let cache: { mtimeMs: number; html: string } | undefined;

export async function isPlayerBuilt(path = PLAYER_HTML_PATH): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Read the built player (cached by mtime); a short explanatory page if it hasn't been built. */
export async function loadPlayerHtml(path = PLAYER_HTML_PATH): Promise<{ html: string; built: boolean }> {
  try {
    const { mtimeMs } = await stat(path);
    if (!cache || cache.mtimeMs !== mtimeMs) cache = { mtimeMs, html: await readFile(path, "utf8") };
    return { html: cache.html, built: true };
  } catch {
    return { html: NOT_BUILT_HTML, built: false };
  }
}
