/**
 * Export JSON Schemas for the artefacts that leave the TypeScript world:
 *
 *   agents/schemas/intelligence-patch.schema.json  - what every AI provider must return
 *   agents/schemas/wrapped-report.schema.json      - the deterministic report / ledger
 *   agents/schemas/share-bundle.schema.json        - the share-safe projection
 *
 * The patch schema is also copied into the Cowork skill package
 * (agents/cowork/workwrapped-research/references/) so the uploaded skill is self-contained.
 *
 * Usage:  npx tsx scripts/export-json-schema.ts
 *
 * The zod schemas in packages/schema/src are the single source of truth; never edit the
 * generated files by hand. Re-run this script after any schema change.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { IntelligencePatch, ShareBundle, WrappedReport, SCHEMA_VERSION } from "../packages/schema/src/index";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Resolve zod from the schema package so we use the exact instance the schemas were built with
// (zod is a dependency of @workwrapped/schema, not of the workspace root).
const requireFromSchema = createRequire(join(root, "packages", "schema", "package.json"));
const { z } = (await import(pathToFileURL(requireFromSchema.resolve("zod")).href)) as typeof import("zod");

type Io = "input" | "output";

interface Target {
  file: string;
  title: string;
  description: string;
  schema: Parameters<typeof z.toJSONSchema>[0];
  /**
   * "input": what a producer may send (fields with zod defaults are optional) - right for
   * provider patches. "output": the fully-defaulted shape a consumer reads.
   */
  io: Io;
  copies?: string[];
}

const BASE_ID = "https://workwrapped.local/schemas";

const targets: Target[] = [
  {
    file: "agents/schemas/intelligence-patch.schema.json",
    title: "WorkWrapped IntelligencePatch",
    description:
      "A compact, validated set of operations an intelligence provider may apply to a WorkWrapped report. " +
      "Metrics are not patchable. Generated from packages/schema/src/patch.ts - do not edit by hand.",
    schema: IntelligencePatch,
    io: "input",
    copies: ["agents/cowork/workwrapped-research/references/intelligence-patch.schema.json"],
  },
  {
    file: "agents/schemas/wrapped-report.schema.json",
    title: "WorkWrapped WrappedReport",
    description:
      "The shared annual intelligence ledger produced by deterministic analytics. " +
      "Generated from packages/schema/src/report.ts - do not edit by hand.",
    schema: WrappedReport,
    io: "output",
  },
  {
    file: "agents/schemas/share-bundle.schema.json",
    title: "WorkWrapped ShareBundle",
    description:
      "A share-safe projection of a report that the employee explicitly approved (no evidence excerpts or links). " +
      "Generated from packages/schema/src/report.ts - do not edit by hand.",
    schema: ShareBundle,
    io: "output",
  },
];

for (const t of targets) {
  const json = z.toJSONSchema(t.schema, {
    target: "draft-2020-12",
    io: t.io,
    unrepresentable: "throw",
    reused: "inline",
  }) as Record<string, unknown>;

  const name = t.file.split("/").pop()!;
  const doc = {
    $schema: json.$schema ?? "https://json-schema.org/draft/2020-12/schema",
    $id: `${BASE_ID}/${name}`,
    title: t.title,
    description: t.description,
    "x-workwrapped-schema-version": SCHEMA_VERSION,
    ...Object.fromEntries(Object.entries(json).filter(([k]) => k !== "$schema")),
  };
  const text = `${JSON.stringify(doc, null, 2)}\n`;

  for (const out of [t.file, ...(t.copies ?? [])]) {
    const abs = join(root, out);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, "utf8");
    console.log(`wrote ${relative(root, abs).replace(/\\/g, "/")} (${text.length} bytes)`);
  }
}
