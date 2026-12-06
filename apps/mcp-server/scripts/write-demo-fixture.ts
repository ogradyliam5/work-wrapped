/**
 * Regenerate apps/mcp-server/fixtures/demo-report.json (synthetic data only) from
 * @workwrapped/demo-data + @workwrapped/analytics, so dev mode has a rich demo even when those
 * packages can't be imported at runtime.
 *
 *   pnpm --filter @workwrapped/mcp-server fixture:demo
 */
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { loadDemoReport } from "../src/demo";

const { report, source } = await loadDemoReport({ year: 2026 });
if (source !== "demo-data") {
  console.error(`demo-data/analytics unavailable (got "${source}"); fixture not written.`);
  process.exit(1);
}
const out = fileURLToPath(new URL("../fixtures/demo-report.json", import.meta.url));
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(report, null, 1), "utf8");
console.log(`Wrote ${out} (${report.slides.length} slides, ${report.events.length} events).`);
