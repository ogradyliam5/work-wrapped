import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FileLedgerStore, MemoryLedgerStore, OutdatedReportError, safeSegment, type LedgerStore } from "../store";
import { buildMinimalReport } from "../minimal-report";
import { defaultPreferences } from "../review";
import { ALICE, BOB } from "./helpers";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function makeStores(): Promise<[string, LedgerStore][]> {
  const dir = await mkdtemp(join(tmpdir(), "ww-store-"));
  dirs.push(dir);
  return [
    ["memory", new MemoryLedgerStore()],
    ["file", new FileLedgerStore(dir)],
  ];
}

describe("LedgerStore implementations", () => {
  it("round-trips reports and preferences, newest first", async () => {
    for (const [name, store] of await makeStores()) {
      const ledger = store.forUser(ALICE);
      const older = buildMinimalReport({ reportId: "rep_2025", year: 2025, now: new Date("2025-12-01T00:00:00Z") });
      const newer = buildMinimalReport({ reportId: "rep_2026", year: 2026 });
      await ledger.saveReport(older);
      await ledger.saveReport(newer);
      expect((await ledger.listReports()).map((r) => r.reportId), name).toEqual(["rep_2026", "rep_2025"]);
      expect((await ledger.loadReport())?.reportId, name).toBe("rep_2026");
      expect((await ledger.loadReport("rep_2025"))?.period.label, name).toBe("2025");
      expect(await ledger.loadReport("missing"), name).toBeUndefined();

      const prefs = { ...defaultPreferences(ALICE.userId), showArchetype: false };
      await ledger.savePreferences(prefs);
      expect((await ledger.loadPreferences())?.showArchetype, name).toBe(false);
    }
  });

  it("isolates users completely", async () => {
    for (const [name, store] of await makeStores()) {
      await store.forUser(ALICE).saveReport(buildMinimalReport({ reportId: "rep_alice" }));
      await store.forUser(ALICE).savePreferences(defaultPreferences(ALICE.userId));
      const bob = store.forUser(BOB);
      expect(await bob.listReports(), name).toEqual([]);
      expect(await bob.loadReport("rep_alice"), name).toBeUndefined();
      expect(await bob.loadReport(), name).toBeUndefined();
      expect(await bob.loadPreferences(), name).toBeUndefined();
      expect(await bob.deleteReport("rep_alice"), name).toBe(0);
      expect(await bob.deleteAll(), name).toEqual({ reports: 0, preferences: false });
      expect((await store.forUser(ALICE).listReports()).length, name).toBe(1);
    }
  });

  it("deletes one report or everything", async () => {
    for (const [name, store] of await makeStores()) {
      const ledger = store.forUser(ALICE);
      await ledger.saveReport(buildMinimalReport({ reportId: "a" }));
      await ledger.saveReport(buildMinimalReport({ reportId: "b" }));
      await ledger.savePreferences(defaultPreferences(ALICE.userId));
      expect(await ledger.deleteReport("a"), name).toBe(1);
      expect((await ledger.listReports()).map((r) => r.reportId), name).toEqual(["b"]);
      expect(await ledger.deleteAll(), name).toEqual({ reports: 1, preferences: true });
      expect(await ledger.listReports(), name).toEqual([]);
      expect(await ledger.loadPreferences(), name).toBeUndefined();
    }
  });

  it("file store keeps hostile ids inside the user's directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ww-store-"));
    dirs.push(dir);
    const store = new FileLedgerStore(dir);
    const evil = { ...ALICE, userId: "../../etc" };
    await store.forUser(evil).saveReport(buildMinimalReport({ reportId: "../../escape" }));
    const top = await readdir(dir);
    expect(top).toEqual([safeSegment("../../etc")]);
    expect(top[0]).toMatch(/^h_[0-9a-f]{40}$/);
    const files = await readdir(join(dir, top[0]!, "reports"));
    expect(files).toEqual([`${safeSegment("../../escape")}.json`]);
    expect((await store.forUser(evil).loadReport("../../escape"))?.reportId).toBe("../../escape");
  });

  it("rejects invalid reports", async () => {
    for (const [, store] of await makeStores()) {
      await expect(store.forUser(ALICE).saveReport({ reportId: "x" } as never)).rejects.toThrow();
    }
  });

  it("marks a report that no longer parses as outdated", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ww-store-outdated-"));
    try {
      const store = new FileLedgerStore(dir);
      const ledger = store.forUser(ALICE);
      const report = buildMinimalReport({ year: 2026 });
      await ledger.saveReport(report);
      const [userDir] = await readdir(dir);
      await writeFile(join(dir, userDir!, "reports", `${safeSegment(report.reportId)}.json`), JSON.stringify({ reportId: report.reportId, schemaVersion: "0.9" }), "utf8");
      const err = await ledger.loadReport(report.reportId).then(() => undefined, (e: unknown) => e);
      expect(err).toBeInstanceOf(OutdatedReportError);
      expect((err as OutdatedReportError).reportId).toBe(report.reportId);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

