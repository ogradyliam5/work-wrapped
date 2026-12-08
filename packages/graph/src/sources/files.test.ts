import type { ReportingPeriod } from "@workwrapped/schema";
import { describe, expect, it } from "vitest";
import { acquireDataset } from "../acquire";
import { type FakeRequest, fakeGraph, fakeTokens, json, noSleep, type Handler } from "../testing/fake-graph";
import { ME, prefs } from "../testing/fixtures";
import { aiContext, filesQuery, humaniseTaskFolder, isNoisePath } from "./files";

const YEAR: ReportingPeriod = { kind: "calendar-year", start: "2026-01-01", end: "2026-12-31", timeZone: "Europe/Dublin", label: "2026" };
const MEGAN = { user: { id: ME.id, displayName: "Megan Bowen", email: "MeganB@contoso.com" } };
const ONEDRIVE = "https://contoso-my.sharepoint.com/personal/meganb_contoso_com/Documents";

const item = (id: string, name: string, folderPath: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  file: { mimeType: "application/octet-stream" },
  size: 1000,
  webUrl: `${ONEDRIVE}/${folderPath ? `${folderPath}/` : ""}${name}`,
  createdDateTime: "2026-05-01T09:00:00Z",
  lastModifiedDateTime: "2026-05-02T09:00:00Z",
  createdBy: MEGAN,
  lastModifiedBy: MEGAN,
  ...extra,
});
const hit = (resource: ReturnType<typeof item>) => ({ hitId: resource.id, rank: 1, summary: "", resource });
const searchReply = (hits: unknown[], total = hits.length, more = false) => json({ value: [{ searchTerms: [], hitsContainers: [{ total, moreResultsAvailable: more, hits }] }] });

async function filesOnly(routes: Array<[RegExp | string, Handler]>) {
  const g = fakeGraph(routes);
  const sources = { "mail-sent": false, "mail-received": false, calendar: false, "teams-chat": false, "teams-channel": false, files: true, planner: false, todo: false, transcript: false };
  const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources }), fetchImpl: g.fetch, sleep: noSleep, now: () => new Date("2026-12-06T00:00:00Z") });
  return { dataset, g, cov: dataset.coverage.find((c) => c.source === "files") };
}

describe("files query", () => {
  it("narrows search to the period, document types and the person as author or last editor", () => {
    const q = filesQuery({ start: new Date("2026-01-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z"), user: ME }, true);
    expect(q).toContain("LastModifiedTime>2025-12-31 AND LastModifiedTime<2027-01-02");
    expect(q).toContain("filetype:docx OR");
    expect(q).toContain("filetype:pdf");
    expect(q).not.toContain("filetype:md");
    expect(q).toContain('(Author:"Megan Bowen" OR ModifiedBy:"Megan Bowen")');
    expect(filesQuery({ start: new Date("2026-01-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z"), user: ME }, false)).not.toContain("Author:");
  });

  it("recognises Copilot Chat and Cowork work from where it was saved", () => {
    expect(aiContext(["Documents", "Cowork", "Tasks", "Board pack refresh"])).toEqual({ madeWith: "cowork", coworkTask: "Board pack refresh" });
    expect(aiContext(["Documents", "Cowork", "Tasks", "Board pack refresh", "drafts"])).toEqual({ madeWith: "cowork", coworkTask: "Board pack refresh" });
    expect(aiContext(["Microsoft Copilot Chat Files"])).toEqual({ madeWith: "copilot-chat" });
    expect(aiContext([], { application: { displayName: "M365Chat" } })).toEqual({ madeWith: "copilot-chat" });
    expect(aiContext(["Documents", "Cowork", "Tasks"])).toEqual({});
    expect(aiContext(["Projects", "Atlas"])).toEqual({});
  });

  it("turns Cowork task folder names into readable titles", () => {
    expect(humaniseTaskFolder("zava-financial-services-external-audit-2026-08-26")).toBe("Zava financial services external audit");
    expect(humaniseTaskFolder("designing-an-ai-qualitative-research-2026-10-08-0954")).toBe("Designing an ai qualitative research");
    expect(humaniseTaskFolder("Board pack refresh")).toBe("Board pack refresh");
    expect(humaniseTaskFolder("2026-10-08")).toBe("2026-10-08");
  });

  it("treats dependency and tooling folders as noise, but not ordinary folder names", () => {
    expect(isNoisePath(["Projects", "Atlas", "node_modules", "pkg"])).toBe(true);
    expect(isNoisePath(["Repo", ".git"])).toBe(true);
    expect(isNoisePath(["Build", "Site plans"])).toBe(false);
  });
});

describe("fetchFiles", () => {
  it("keeps my documents, reads Copilot Chat and Cowork folders, and drops dependency folders", async () => {
    const atlas = item("f-atlas", "Atlas cutover plan.docx", "Projects/Atlas");
    const coworkDeck = item("f-deck", "Board pack.pptx", "Documents/Cowork/Tasks/Board pack refresh");
    const vendored = item("f-nm", "LICENSE.docx", "Projects/Atlas/node_modules/somepkg");
    const someoneElse = item("f-adele", "Ops budget.xlsx", "Shared", { createdBy: { user: { displayName: "Adele Vance" } }, lastModifiedBy: { user: { displayName: "Adele Vance" } } });
    const copilotBrief = item("f-brief", "Retention brief.docx", "Microsoft Copilot Chat Files", { createdBy: { ...MEGAN, application: { displayName: "M365Chat" } } });
    const copilotNotes = item("f-notes", "Tutorial 1.md", "Microsoft Copilot Chat Files");
    const copilotImage = item("f-img", "chart.png", "Microsoft Copilot Chat Files");
    const taskReadme = item("f-readme", "SUMMARY.md", "Documents/Cowork/Tasks/Board pack refresh");
    const deliverable = item("f-out", "Findings.md", "Documents/Cowork/Tasks/board-pack-refresh-2026-09-03/output");
    const inputFile = item("f-in", "brief.docx", "Documents/Cowork/Tasks/board-pack-refresh-2026-09-03/input");
    const oldTask = { id: "task-old", name: "Last year's thing", folder: { childCount: 3 }, createdDateTime: "2025-03-01T00:00:00Z", lastModifiedDateTime: "2025-04-01T00:00:00Z" };
    const task = { id: "task-board", name: "Board pack refresh", folder: { childCount: 4 }, createdDateTime: "2026-09-01T00:00:00Z", lastModifiedDateTime: "2026-09-03T00:00:00Z" };

    const { dataset, g, cov } = await filesOnly([
      ["/search/query", () => searchReply([hit(atlas), hit(coworkDeck), hit(vendored), hit(someoneElse)])],
      ["/me/drive/root:/Microsoft Copilot Chat Files:/children", () => json({ value: [copilotBrief, copilotNotes, copilotImage] })],
      ["/me/drive/root:/Documents/Cowork/Tasks:/children", () => json({ value: [task, oldTask] })],
      ["/me/drive/items/task-board/children", () => json({ value: [coworkDeck, taskReadme, { id: "sub", name: "node_modules", folder: { childCount: 900 } }, { id: "out-board", name: "output", folder: { childCount: 1 } }, { id: "in-board", name: "input", folder: { childCount: 1 } }] })],
      ["/me/drive/items/out-board/children", () => json({ value: [deliverable] })],
      ["/me/drive/items/in-board/children", () => json({ value: [inputFile] })],
    ]);

    const byId = Object.fromEntries(dataset.files.map((f) => [f.id, f]));
    expect(Object.keys(byId).sort()).toEqual(["f-atlas", "f-brief", "f-deck", "f-notes", "f-out", "f-readme"]);
    expect(byId["f-out"]).toMatchObject({ madeWith: "cowork", coworkTask: "Board pack refresh", folder: "Board pack refresh", fromSearch: false });
    expect(g.paths().some((p) => p.includes("in-board"))).toBe(false); // inputs aren't the person's output
    expect(byId["f-atlas"]).toMatchObject({ folder: "Atlas", location: "onedrive", fromSearch: true });
    expect(byId["f-atlas"]?.madeWith).toBeUndefined();
    expect(byId["f-deck"]).toMatchObject({ madeWith: "cowork", coworkTask: "Board pack refresh", folder: "Board pack refresh" });
    expect(byId["f-readme"]).toMatchObject({ madeWith: "cowork", coworkTask: "Board pack refresh", fromSearch: false });
    expect(byId["f-brief"]).toMatchObject({ madeWith: "copilot-chat", folder: "Microsoft Copilot Chat Files" });
    expect(byId["f-notes"]).toMatchObject({ madeWith: "copilot-chat" });

    // One search call (everything fitted on the first page); old Cowork tasks are never opened.
    expect(g.calls.filter((c) => c.path === "/search/query")).toHaveLength(1);
    expect(g.paths().some((p) => p.includes("task-old"))).toBe(false);
    expect(cov).toMatchObject({ status: "complete", exhaustive: false });
  });

  it("works when the person has no Copilot Chat or Cowork folders", async () => {
    const { dataset, cov } = await filesOnly([["/search/query", () => searchReply([hit(item("f1", "Plan.docx", "Projects"))])]]);
    expect(dataset.files.map((f) => f.id)).toEqual(["f1"]);
    expect(cov?.status).toBe("complete");
  });

  it("falls back to an unfiltered document search when the author hint finds nothing", async () => {
    const queries: string[] = [];
    const { dataset, cov } = await filesOnly([
      [
        "/search/query",
        (r: FakeRequest) => {
          const q = (r.body as { requests: Array<{ query: { queryString: string } }> }).requests[0]!.query.queryString;
          queries.push(q);
          return q.includes("Author:") ? searchReply([], 0) : searchReply([hit(item("f1", "Plan.docx", "Projects"))]);
        },
      ],
    ]);
    expect(queries).toHaveLength(2);
    expect(queries[1]).not.toContain("Author:");
    expect(dataset.files.map((f) => f.id)).toEqual(["f1"]);
    expect(cov?.notes.join(" ")).toMatch(/Searching by author found nothing/);
  });

  it("fetches further result pages in parallel, up to the cap", async () => {
    const froms: number[] = [];
    const { dataset } = await filesOnly([
      [
        "/search/query",
        (r: FakeRequest) => {
          const req = (r.body as { requests: Array<{ from: number; size: number }> }).requests[0]!;
          froms.push(req.from);
          const hits = Array.from({ length: Math.max(0, Math.min(req.size, 1200 - req.from)) }, (_, i) => hit(item(`f${req.from + i}`, `Doc ${req.from + i}.docx`, "Projects")));
          return searchReply(hits, 1200, req.from + hits.length < 1200);
        },
      ],
    ]);
    expect(froms.sort((a, b) => a - b)).toEqual([0, 500, 1000]);
    expect(dataset.files).toHaveLength(1200);
  });

  it("keeps files complete when search hits its cap", async () => {
    const g = fakeGraph([
      [
        "/search/query",
        (r: FakeRequest) => {
          const req = (r.body as { requests: Array<{ from: number; size: number }> }).requests[0]!;
          const hits = Array.from({ length: Math.max(0, Math.min(req.size, 1200 - req.from)) }, (_, i) => hit(item(`f${req.from + i}`, `Doc ${req.from + i}.docx`, "Projects")));
          return searchReply(hits, 1200, req.from + hits.length < 1200);
        },
      ],
    ]);
    const sources = { "mail-sent": false, "mail-received": false, calendar: false, "teams-chat": false, "teams-channel": false, files: true, planner: false, todo: false, transcript: false };
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources }), fetchImpl: g.fetch, sleep: noSleep, limits: { maxFiles: 500 }, now: () => new Date("2026-12-06T00:00:00Z") });
    const cov = dataset.coverage.find((c) => c.source === "files");
    expect(cov).toMatchObject({ status: "complete", exhaustive: false });
    expect(cov?.notes.some((n) => /^Search results capped at/.test(n))).toBe(true);
  });
});

