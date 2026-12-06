import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { defineConfig } from "vite";

/** Local MCP Apps host for previewing the player (proxies /mcp to the local MCP server). */
const here = fileURLToPath(new URL(".", import.meta.url));
const target = process.env.WW_MCP_URL ?? `http://127.0.0.1:${process.env.WW_PORT ?? 3978}`;

export default defineConfig({
  root: resolve(here, "dev-host"),
  server: {
    port: Number(process.env.WW_DEVHOST_PORT ?? 5180),
    strictPort: true,
    proxy: { "/mcp": { target, changeOrigin: true } },
  },
});
