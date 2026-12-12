import { describe, expect, it } from "vitest";
import {
  SCENE_ORDER,
  WrappedSlide,
  type Metric,
  type SlideOf,
} from "@workwrapped/schema";
import { cloneRich, richReport } from "./fixtures/report.fixture";
import { cloneSparse } from "./fixtures/sparse.fixture";
import { metric, withPeriod } from "./fixtures/builders";
import { HEADLINE_MAX, planSlides, type StoryReport } from "./index";

type FilesSlide = SlideOf<"files">;
/** The files scene in isolation: plan without the 15-scene default cap, which can drop it from a rich year. */
const ALL_SCENES = { maxScenes: Number.POSITIVE_INFINITY };
const filesOf = (r: StoryReport, opts = {}) =>
  planSlides(r, { ...ALL_SCENES, ...opts }).find((s) => s.scene === "files") as
    FilesSlide | undefined;
const setMetric = (r: StoryReport, id: string, patch: Partial<Metric>) => {
  r.metrics = r.metrics.map((m) => (m.id === id ? { ...m, ...patch } : m));
};

describe("files scene", () => {
  const slide = filesOf(richReport)!;

  it("sits right after rhythm and validates against the slide contract", () => {
    expect(SCENE_ORDER.indexOf("files")).toBe(
      SCENE_ORDER.indexOf("rhythm") + 1,
    );
    const scenes = planSlides(richReport, ALL_SCENES).map((s) => s.scene);
    expect(scenes.indexOf("files")).toBe(scenes.indexOf("rhythm") + 1);
    expect(WrappedSlide.safeParse(slide).success).toBe(true);
    expect(slide.headline.length).toBeLessThanOrEqual(HEADLINE_MAX);
    expect(slide.kicker?.length).toBeGreaterThan(0);
  });

  it("shows the lower bound with a + and explains it", () => {
    expect(slide.data.total).toBe(386);
    expect(slide.data.bound).toBe("lower-bound");
    expect(slide.headline).toContain("386+");
    expect(slide.footnote).toMatch(/Figures with a \+ are lower bounds/);
    expect(slide.footnote).toMatch(/File names are never shown/);
    expect(slide.footnote).toMatch(/not a score/);
  });

  it("carries families and locations largest first, without zeros, and two short facts", () => {
    expect(slide.data.families.map((f) => f.family)).toEqual([
      "word",
      "excel",
      "powerpoint",
      "pdf",
      "image",
      "onenote",
      "loop",
      "visio",
      "other",
      "video",
    ]);
    expect(slide.data.families[0]).toEqual({
      family: "word",
      label: "Word",
      value: 160,
    });
    expect(slide.data.locations.map((l) => l.label)).toEqual([
      "SharePoint",
      "OneDrive",
      "Teams",
      "Somewhere else",
    ]);
    expect(slide.data.peakMonth).toEqual({
      month: "2026-10",
      label: "October",
      value: 52,
    });
    expect(slide.data.facts).toHaveLength(2);
    // Word is the largest family but not a majority, so the type fact names the top two.
    expect(slide.data.facts[0]).toMatch(/Word documents.*Excel spreadsheets/);
    expect([
      "SharePoint was their most common home",
      "More lived in SharePoint than anywhere else",
      "Your busiest file month was October",
      "October was your busiest file month",
      "Files peaked in October",
    ]).toContain(slide.data.facts[1]);
    for (const f of slide.data.facts)
      expect(f.length).toBeLessThanOrEqual(HEADLINE_MAX);
  });

  it("says 'Mostly' only for a majority, and 'Most of them' only when most files lived there", () => {
    const r = cloneRich();
    setMetric(r, "files.touched", {
      value: 455,
      breakdown: { "2026-09": 455 },
    }); // one active month: no peak fact
    setMetric(r, "files.byType", {
      value: 455,
      breakdown: { word: 300, excel: 100, pdf: 55 },
    });
    setMetric(r, "files.byLocation", {
      value: 455,
      breakdown: { onedrive: 400, sharepoint: 55 },
    });
    const s = filesOf(r)!;
    expect(s.headline).toContain("455+");
    expect(s.data.peakMonth).toBeUndefined();
    expect(s.data.facts[0]).toMatch(
      /^(Mostly Word documents|Word documents led the way|Your go-to: Word documents)$/,
    );
    expect(s.data.facts[1]).toMatch(
      /^(Most of them lived in OneDrive|OneDrive was home for most of them)$/,
    );
  });

  it("names the busiest month from the files.touched breakdown", () => {
    const r = cloneRich();
    r.metrics = r.metrics.filter(
      (m) => m.id !== "files.byLocation" && m.id !== "files.byType",
    );
    const s = filesOf(r)!;
    expect(s.data.families).toEqual([]);
    expect(s.data.locations).toEqual([]);
    expect(s.data.facts[0]).toMatch(/October/);
  });

  it("never shows file names, and never a site that matches a hidden project or excluded keyword", () => {
    const r = cloneRich();
    r.metrics = r.metrics.filter(
      (m) =>
        !["files.byType", "files.byLocation", "files.created"].includes(m.id),
    );
    r.metrics = r.metrics.map((m) =>
      m.id === "files.touched" ? { ...m, breakdown: undefined } : m,
    );
    setMetric(r, "files.topSites", {
      valueLabel: "Vendor Review",
      breakdown: { "Vendor Review": 90, "Project Atlas": 30 },
    });
    const hidden = filesOf(r)!;
    expect(JSON.stringify(hidden)).not.toContain("Vendor Review");

    setMetric(r, "files.topSites", {
      valueLabel: "Harbour Data Platform",
      breakdown: { "Harbour Data Platform": 90, "Project Atlas": 30 },
    });
    expect(filesOf(r)!.data.facts.join(" ")).toMatch(/Harbour Data Platform/);
    const excluded = filesOf(r, {
      preferences: { excludedKeywords: ["harbour"] },
    });
    expect(JSON.stringify(excluded ?? {}).toLowerCase()).not.toContain(
      "harbour",
    );

    for (const s of planSlides(richReport, ALL_SCENES))
      expect(JSON.stringify(s)).not.toMatch(/\.(docx|xlsx|pptx|pdf)\b/i);
  });

  it("is omitted when files were denied, not requested, turned off, or fewer than 5 files were touched", () => {
    for (const status of [
      "denied",
      "not-requested",
      "unavailable",
      "error",
    ] as const) {
      const r = cloneRich();
      r.coverage = r.coverage.map((c) =>
        c.source === "files" ? { ...c, status } : c,
      );
      expect(filesOf(r), status).toBeUndefined();
    }
    expect(
      filesOf(richReport, { preferences: { sources: { files: false } } }),
    ).toBeUndefined();

    const few = cloneRich();
    setMetric(few, "files.touched", { value: 4 });
    expect(filesOf(few)).toBeUndefined();
    setMetric(few, "files.touched", { value: 5 });
    expect(filesOf(few)?.data.total).toBe(5);

    const none = cloneRich();
    none.metrics = none.metrics.filter((m) => m.id !== "files.touched");
    expect(filesOf(none)).toBeUndefined();

    // The sparse fixture's files source was denied.
    expect(filesOf(cloneSparse())).toBeUndefined();
  });

  it("drops no '+' when files were enumerated exhaustively", () => {
    const r = cloneRich();
    r.coverage = r.coverage.map((c) =>
      c.source === "files" ? { ...c, status: "complete", exhaustive: true } : c,
    );
    for (const id of [
      "files.touched",
      "files.created",
      "files.byType",
      "files.byLocation",
      "files.topSites",
    ])
      setMetric(r, id, { completeness: "complete" });
    const s = filesOf(r)!;
    expect(s.data.bound).toBe("exact");
    expect(s.headline).not.toContain("+");
    expect(s.footnote).not.toMatch(/lower bounds/);
  });

  it("adds an honest fact about files made with Copilot Chat or in Cowork tasks, never about productivity", () => {
    const withAi = (copilot: number, cowork: number, tasks: number) => {
      const r = cloneRich();
      r.metrics.push(
        metric(
          "files.madeWithAi",
          "Files made with Copilot or Cowork",
          copilot + cowork,
          "count",
          "Files that Copilot Chat or Cowork produced, recognised by where those tools save files. It shows how you used these tools, not how productive you were.",
          ["files"],
          {
            completeness: "lower-bound",
            breakdown: { "copilot-chat": copilot, cowork },
          },
        ),
        metric(
          "cowork.tasks",
          "Cowork tasks",
          tasks,
          "count",
          "Distinct Cowork tasks with files created or changed during the period.",
          ["files"],
          { completeness: "lower-bound" },
        ),
      );
      return filesOf(r)!;
    };
    const both = withAi(12, 40, 9);
    expect(both.data.facts).toHaveLength(3);
    expect(both.data.facts[1]).toMatch(
      /^12[+] (made with Copilot, plus|from Copilot Chat, and) 9[+] Cowork tasks$/,
    );
    expect(both.footnote).toMatch(
      /how you used those tools, not how productive you were/,
    );
    expect(both.footnote).toMatch(/Cowork tasks: Distinct Cowork tasks/);
    expect(WrappedSlide.safeParse(both).success).toBe(true);

    expect(withAi(12, 0, 0).data.facts[1]).toMatch(
      /^12[+] (made with Microsoft 365 Copilot|came from Copilot Chat)$/,
    );
    expect(withAi(0, 14, 1).data.facts[1]).toMatch(
      /^1[+] Cowork task( in the mix)?$/,
    );
    const none = withAi(0, 0, 0);
    expect(none.data.facts).toHaveLength(2);
    expect(none.footnote).not.toMatch(/Copilot/);
    for (const s of [both, none])
      expect(`${s.headline} ${s.data.facts.join(" ")}`).not.toMatch(
        /productiv/i,
      );
  });

  it("is deterministic and varies copy between reports", () => {
    expect(filesOf(cloneRich())).toEqual(slide);
    const headlines = new Set<string>();
    for (let i = 0; i < 16; i++) {
      const r = cloneRich();
      r.reportId = `rpt-files-${i}`;
      headlines.add(filesOf(r)!.headline);
    }
    expect(headlines.size).toBeGreaterThan(1);
  });
});

describe("files scene and the story's own period", () => {
  it("talks about a named period in the files scene", () => {
    // The headline is one of several phrasings, picked by the report's id; not every phrasing names the period.
    const scenes = Array.from({ length: 12 }, (_, i) => {
      const report = withPeriod(
        { ...richReport, reportId: `rpt_named_${i}` },
        {
          kind: "custom",
          start: "2026-03-01",
          end: "2026-08-31",
          label: "Promotion period",
          name: "Promotion period",
        },
      );
      const files = planSlides(report, ALL_SCENES).find(
        (s) => s.scene === "files",
      );
      expect(files).toBeDefined();
      return JSON.stringify(files);
    });
    for (const scene of scenes) {
      expect(scene).not.toContain("2026-03-01");
      // "your promotion period" (sentence case from periodWords), never the raw label "Your Promotion period".
      expect(scene).not.toMatch(/Your Promotion period/);
    }
    expect(scenes.some((scene) => /[Yy]our promotion period/.test(scene))).toBe(
      true,
    );
  });
});
