import { UserPreferences, type WrappedReport } from "@workwrapped/schema";
import { describe, expect, it } from "vitest";
import { OneDriveLedgerStore } from "./store";
import { fakeGraph, fakeTokens, graphError, json, noSleep } from "./testing/fake-graph";
import { ME } from "./testing/fixtures";

function report(reportId: string, version = 0): WrappedReport {
  return {
    schemaVersion: "1.0.0",
    reportId,
    runId: `run-${reportId}`,
    version,
    user: ME,
    period: { kind: "calendar-year", start: "2026-01-01", end: "2026-12-31", timeZone: "Europe/Dublin", label: "2026" },
    mode: "analytics",
    providersApplied: ["analytics"],
    generatedAt: "2026-12-05T10:00:00.000Z",
    updatedAt: "2026-12-05T10:00:00.000Z",
    coverage: [],
    metrics: [],
    collaborators: [],
    collaborationGraph: { edges: [], communities: [] },
    projects: [],
    themes: [],
    events: [],
    achievements: [],
    timeline: [],
    narrative: { projectStories: {}, lookingAhead: [] },
    evidence: [],
    slides: [],
    appliedPatchIds: [],
    costs: [],
    funnel: { rawRecords: 0, candidateEvents: 0, significantCandidates: 0, highlights: 0, researchCandidates: 0 },
  };
}

/** In-memory OneDrive: path-addressed items, pre-authenticated download URLs, folder must exist before PUT. */
function fakeDrive() {
  const files = new Map<string, string>();
  let folder = false;
  const g = fakeGraph([
    [/^\/dl\//, (r) => (files.has(r.path.slice(4)) ? { status: 200, body: files.get(r.path.slice(4)) } : graphError(404, "itemNotFound"))],
    [
      /^PUT \/me\/drive\/root:\/WorkWrapped\/[^/:]+:\/content$/,
      (r) => {
        if (!folder) return graphError(404, "itemNotFound", "The parent folder does not exist");
        const name = /WorkWrapped\/([^/:]+):\/content/.exec(r.path)?.[1] as string;
        files.set(name, typeof r.body === "string" ? r.body : JSON.stringify(r.body));
        return json({ id: name, name }, 201);
      },
    ],
    ["/me/drive/root/children", (r) => (r.method === "POST" ? ((folder = true), json({ id: "folder", name: "WorkWrapped", folder: {} }, 201)) : undefined)],
    [
      /^\/me\/drive\/root:\/WorkWrapped\/[^/:]+$/,
      (r) => {
        const name = r.path.split("/").pop() as string;
        if (!files.has(name)) return graphError(404, "itemNotFound");
        if (r.method === "DELETE") {
          files.delete(name);
          return { status: 204 };
        }
        return json({ id: name, name, "@microsoft.graph.downloadUrl": `https://contoso-my.sharepoint.com/dl/${name}` });
      },
    ],
  ]);
  return { g, files };
}

describe("OneDriveLedgerStore", () => {
  it("round-trips reports through the user's OneDrive with an index", async () => {
    const { g, files } = fakeDrive();
    const tokens = fakeTokens();
    let t = 0;
    const store = new OneDriveLedgerStore({ tokenProvider: tokens, fetchImpl: g.fetch, sleep: noSleep, now: () => new Date(Date.UTC(2026, 11, 6, 10, t++)) });

    expect(await store.load()).toBeUndefined();
    expect(await store.list()).toEqual([]);

    await store.save(report("r-2025"));
    await store.save(report("r-2026", 3));
    expect([...files.keys()].sort()).toEqual(["index.json", "r-2025.json", "r-2026.json"]);
    expect(tokens.requested.every((s) => s.join() === "Files.ReadWrite")).toBe(true);

    const latest = await store.load();
    expect(latest?.reportId).toBe("r-2026");
    expect(latest?.version).toBe(3);
    expect((await store.load("r-2025"))?.reportId).toBe("r-2025");
    expect((await store.list()).map((e) => e.reportId)).toEqual(["r-2026", "r-2025"]);
    for (const e of await store.list()) expect(e).toMatchObject({ periodStart: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), periodEnd: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });

    // Downloads use the pre-authenticated URL and never carry the bearer token.
    const download = g.calls.find((c) => c.url.hostname === "contoso-my.sharepoint.com");
    expect(download?.headers.authorization).toBeUndefined();

    expect(await store.delete("r-2026")).toEqual(["r-2026"]);
    expect((await store.list()).map((e) => e.reportId)).toEqual(["r-2025"]);
    expect((await store.load())?.reportId).toBe("r-2025");

    expect(await store.delete()).toEqual(["r-2025"]);
    expect(files.size).toBe(0);
    expect(await store.load()).toBeUndefined();
  });

  it("round-trips the user's preferences next to their reports", async () => {
    const { g } = fakeDrive();
    const store = new OneDriveLedgerStore({ tokenProvider: fakeTokens(), fetchImpl: g.fetch, sleep: noSleep });
    expect(await store.loadPreferences()).toBeUndefined();
    await store.savePreferences({ ...UserPreferences.parse({ userId: "me" }), invitationOptOut: true });
    const loaded = await store.loadPreferences();
    expect(loaded?.invitationOptOut).toBe(true);
    expect(loaded?.sources["mail-sent"]).toBe(true);
  });

  it("rejects invalid stored JSON on load and invalid reports on save", async () => {
    const { g, files } = fakeDrive();
    const store = new OneDriveLedgerStore({ tokenProvider: fakeTokens(), fetchImpl: g.fetch, sleep: noSleep });
    await store.save(report("ok"));
    files.set("ok.json", JSON.stringify({ reportId: "ok", schemaVersion: "9" }));
    await expect(store.load("ok")).rejects.toThrow(/failed validation/);
    await expect(store.save({ ...report("bad"), version: -1 })).rejects.toThrow();
    await expect(store.save(report("../escape"))).rejects.toThrow(/Unsafe report id/);
  });
});
