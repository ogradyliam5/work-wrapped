#!/usr/bin/env node
/**
 * WorkWrapped CLI — run the pipeline headlessly.
 *
 *   pnpm cli demo [--out out/demo] [--premium-sim]       Synthetic year → report, story, HTML export, Cowork pack
 *   pnpm cli generate --client-id <id> [--tenant <id>]   Your own year via device-code sign-in (delegated)
 *   pnpm cli apply-patch --report r.json --patch p.json  Validate + apply an intelligence patch
 *   pnpm cli export --report r.json [--slides a,b]       Portable HTML of selected scenes
 *   pnpm cli benchmark                                   Analytics timing + ground-truth precision/recall
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyse } from "@workwrapped/analytics";
import { generateDemoDataset, DEMO_GROUND_TRUTH } from "@workwrapped/demo-data";
import { buildShareBundle, exportPortableHtmlFile } from "@workwrapped/export";
import { applyPatch, buildCoworkHandoff, MockPremiumProvider, validatePatch } from "@workwrapped/providers";
import { planSlides } from "@workwrapped/story";
import { WrappedReport, defaultsForPeriod } from "./shared";

const [command = "help", ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  allowPositionals: true,
  options: {
    out: { type: "string" },
    report: { type: "string" },
    patch: { type: "string" },
    slides: { type: "string" },
    "client-id": { type: "string" },
    tenant: { type: "string" },
    period: { type: "string" },
    "premium-sim": { type: "boolean" },
    "metadata-only": { type: "boolean" },
  },
});

const write = (path: string, data: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data, "utf8");
  console.log(`  wrote ${path}`);
};
const readReport = (path: string) => WrappedReport.parse(JSON.parse(readFileSync(path, "utf8")));

async function main() {
  switch (command) {
    case "demo": {
      const out = resolve(values.out ?? "out/demo");
      const t0 = performance.now();
      const dataset = generateDemoDataset({ contentAccess: values["metadata-only"] ? "metadata-only" : "metadata-and-snippets" });
      const t1 = performance.now();
      let report = analyse(dataset);
      const t2 = performance.now();
      console.log(`Synthetic year: ${count(dataset)} records in ${(t1 - t0).toFixed(0)} ms; analysed in ${(t2 - t1).toFixed(0)} ms`);
      console.log(`Funnel: ${JSON.stringify(report.funnel)}`);
      console.log(`Scenes (${report.slides.length}): ${report.slides.map((s) => s.scene).join(", ")}`);
      write(join(out, "report.analytics.json"), JSON.stringify(report, null, 2));
      if (values["premium-sim"]) {
        const patch = await new MockPremiumProvider().enrich(report, { budgetGbp: 3 });
        write(join(out, "patch.simulated-premium.json"), JSON.stringify(patch, null, 2));
        report = applyPatch(report, patch, { replan: (r) => planSlides(r) });
        write(join(out, "report.premium-simulated.json"), JSON.stringify(report, null, 2));
      }
      const pack = buildCoworkHandoff(report);
      write(join(out, pack.fileName), pack.ledgerJson);
      const bundle = buildShareBundle(report, report.slides.filter((s) => s.shareable).map((s) => s.id));
      await exportPortableHtmlFile(bundle, join(out, "wrapped.html"));
      console.log(`  wrote ${join(out, "wrapped.html")}`);
      return;
    }
    case "generate": {
      const clientId = values["client-id"] ?? process.env.WW_CLIENT_ID;
      if (!clientId) throw new Error("Pass --client-id (the 'WorkWrapped Web' app registration) or set WW_CLIENT_ID.");
      const { runGraphGeneration } = await import("./graph");
      const report = await runGraphGeneration({ clientId, tenant: values.tenant ?? process.env.WW_TENANT_ID ?? "organizations", period: defaultsForPeriod(values.period), metadataOnly: !!values["metadata-only"] });
      const out = resolve(values.out ?? `.data/${report.reportId}`);
      write(join(out, "report.json"), JSON.stringify(report, null, 2));
      return;
    }
    case "apply-patch": {
      if (!values.report || !values.patch) throw new Error("Usage: apply-patch --report report.json --patch patch.json");
      const report = readReport(values.report);
      const result = validatePatch(report, JSON.parse(readFileSync(values.patch, "utf8")));
      if (!result.ok) {
        console.error("Patch rejected:\n - " + result.errors.join("\n - "));
        process.exitCode = 2;
        return;
      }
      const next = applyPatch(report, result.patch, { replan: (r) => planSlides(r) });
      write(values.out ?? values.report.replace(/\.json$/, `.v${next.version}.json`), JSON.stringify(next, null, 2));
      return;
    }
    case "export": {
      if (!values.report) throw new Error("Usage: export --report report.json [--slides id1,id2] [--out wrapped.html]");
      const report = readReport(values.report);
      const ids = values.slides ? values.slides.split(",") : report.slides.filter((s) => s.shareable).map((s) => s.id);
      const out = resolve(values.out ?? "out/wrapped.html");
      mkdirSync(dirname(out), { recursive: true });
      await exportPortableHtmlFile(buildShareBundle(report, ids), out);
      console.log(`  wrote ${out}`);
      return;
    }
    case "benchmark": {
      const dataset = generateDemoDataset();
      const runs: number[] = [];
      let report = analyse(dataset);
      for (let i = 0; i < 5; i++) {
        const t = performance.now();
        report = analyse(dataset);
        runs.push(performance.now() - t);
      }
      runs.sort((a, b) => a - b);
      const completed = report.events.filter((e) => e.assertion === "completed");
      const text = (s: string) => s.toLowerCase();
      const found = DEMO_GROUND_TRUTH.achievements.filter((a) =>
        completed.some((e) => e.month.endsWith(`-${a.month}`) && e.evidenceIds.some((id) => text(report.evidence.find((ev) => ev.id === id)?.title ?? "").includes(text(a.subject).slice(0, 18)))),
      );
      const highlightIds = new Set(report.achievements.map((a) => a.eventId));
      const trapsLeaked = DEMO_GROUND_TRUTH.traps.filter((t) =>
        report.events.some((e) => highlightIds.has(e.id) && e.evidenceIds.some((id) => text(report.evidence.find((ev) => ev.id === id)?.title ?? "") === text(t.subject))),
      );
      console.log(`analyse(): median ${runs[2]!.toFixed(0)} ms over ${count(dataset)} records`);
      console.log(`ground-truth recall: ${found.length}/${DEMO_GROUND_TRUTH.achievements.length}`);
      console.log(`traps surfacing as highlights: ${trapsLeaked.length}/${DEMO_GROUND_TRUTH.traps.length}`);
      console.log(`funnel: ${JSON.stringify(report.funnel)}`);
      return;
    }
    default:
      console.log(readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]);
  }
}

function count(d: ReturnType<typeof generateDemoDataset>) {
  return d.mail.length + d.meetings.length + d.chats.length + d.channelMessages.length + d.files.length + d.tasks.length;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
