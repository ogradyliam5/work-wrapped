import * as demoData from "@workwrapped/demo-data";
import * as analyticsModule from "@workwrapped/analytics";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { WrappedReport } from "@workwrapped/schema";
import { buildMinimalReport } from "./minimal-report";

/**
 * Synthetic demo report loader (dev/demo only). Tolerant of sibling packages that are still
 * being built: tries, in order,
 *   1. @workwrapped/demo-data generateDemoDataset() + @workwrapped/analytics analyse()
 *   2. apps/mcp-server/fixtures/demo-report.json
 *   3. a minimal report around @workwrapped/wrapped-ui's sampleSlides
 *   4. the built-in minimal report
 * Real Microsoft 365 data is never read here.
 */
export type DemoSource = "demo-data" | "fixture" | "sample-slides" | "built-in";

export interface DemoOptions {
  year?: number;
  seed?: string;
  firstName?: string;
}

// Static imports so the production bundle includes the synthetic pipeline (still dev/demo-only at runtime).
const MODULES: Record<string, Record<string, unknown>> = {
  "@workwrapped/demo-data": demoData as unknown as Record<string, unknown>,
  "@workwrapped/analytics": analyticsModule as unknown as Record<string, unknown>,
  "@workwrapped/wrapped-ui": {},
};
async function tryImport(spec: string): Promise<Record<string, unknown> | undefined> {
  return MODULES[spec];
}

const FIXTURE_URL = new URL(["..", "fixtures", "demo-report.json"].join("/"), import.meta.url);

export async function loadDemoReport(options: DemoOptions = {}): Promise<{ report: WrappedReport; source: DemoSource }> {
  // 1. Full synthetic pipeline.
  const [demo, analytics] = await Promise.all([tryImport("@workwrapped/demo-data"), tryImport("@workwrapped/analytics")]);
  if (typeof demo?.generateDemoDataset === "function" && typeof analytics?.analyse === "function") {
    try {
      const dataset = (demo.generateDemoDataset as (o: object) => unknown)({ year: options.year, seed: options.seed });
      const parsed = WrappedReport.safeParse(await (analytics.analyse as (d: unknown) => unknown)(dataset));
      if (parsed.success) return { report: parsed.data, source: "demo-data" };
    } catch {
      // fall through to the next source
    }
  }

  // 2. Checked-in fixture.
  try {
    const parsed = WrappedReport.safeParse(JSON.parse(await readFile(fileURLToPath(FIXTURE_URL), "utf8")));
    if (parsed.success) return { report: parsed.data, source: "fixture" };
  } catch {
    // fall through
  }

  // 3. wrapped-ui's sample slides (imports CSS, so this only succeeds under a bundler/test runner).
  const ui = await tryImport("@workwrapped/wrapped-ui");
  if (Array.isArray(ui?.sampleSlides) && ui.sampleSlides.length > 0) {
    try {
      return { report: buildMinimalReport({ year: options.year, firstName: options.firstName, slides: ui.sampleSlides }), source: "sample-slides" };
    } catch {
      // sample slides didn't validate against this report; fall through
    }
  }

  // 4. Built-in.
  return { report: buildMinimalReport({ year: options.year, firstName: options.firstName }), source: "built-in" };
}
