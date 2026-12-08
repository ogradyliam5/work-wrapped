import { describe, expect, it } from "vitest";
import { cloneRich, mailOnlyCompleteReport } from "./fixtures/report.fixture";
import { planSlides } from "./plan";

/**
 * The coverage a real run produced: one meeting chat you no longer have access to, files capped by
 * search, and history that starts after the period began. None of that is missing data, so no
 * number should read "at least"; the footnotes say what happened instead. Notes use this repo's
 * acquisition texts (packages/graph).
 */
function realWorldCoverage() {
  const r = cloneRich();
  r.coverage = r.coverage.map((c) => {
    if (c.source === "teams-chat") return { ...c, status: "partial" as const, notes: ["Chat 19:abc…: messages unavailable (HTTP 403)."] };
    if (c.source === "files")
      return {
        ...c,
        status: "partial" as const,
        exhaustive: false,
        notes: [
          "Search results capped at 2375 of about 9000 documents (limit maxFiles).",
          "Documents (Word, Excel, PowerPoint, PDF, OneNote, Loop, Visio) come from Microsoft Search, which is relevance- and security-trimmed, so counts are a lower bound.",
        ],
      };
    if (c.source === "teams-channel") return { ...c, status: "complete" as const, notes: [] };
    if (c.source === "mail-sent") return { ...c, retentionGapDetected: true, earliestRecord: "2026-04-26T09:00:00.000Z" };
    if (c.source === "calendar") return { ...c, retentionGapDetected: true, earliestRecord: "2026-06-04T09:00:00.000Z" };
    return c;
  });
  r.metrics = r.metrics.map((m) => ({ ...m, completeness: m.sources.includes("files") ? ("lower-bound" as const) : ("complete" as const) }));
  return r;
}

describe("coverage wording on real-world data", () => {
  const slides = planSlides(realWorldCoverage(), { maxScenes: Number.POSITIVE_INFINITY });
  const text = (s: (typeof slides)[number]) => `${s.kicker ?? ""} ${s.headline}`;

  it("never says 'at least' in a kicker or headline", () => {
    for (const s of slides) expect(text(s), s.scene).not.toMatch(/at least/i);
  });

  it("says once, on the intro, that history starts after the period began", () => {
    const intro = slides.find((s) => s.scene === "intro")!;
    expect(intro.footnote).toMatch(/start on 26 Apr 2026 or later/);
    expect(intro.footnote).not.toMatch(/lower bounds/);
  });

  it("explains a search cap on the files scene", () => {
    const files = slides.find((s) => s.scene === "files");
    expect(files).toBeDefined();
    expect(files!.footnote).toMatch(/stopped after 2,375 results/);
    expect(files!.data).toMatchObject({ bound: "exact" });
    expect(files!.headline).not.toMatch(/\d\+/);
  });

  it("still says 'at least' when a source really stopped early", () => {
    const r = realWorldCoverage();
    r.coverage = r.coverage.map((c) => (c.source === "mail-sent" ? { ...c, status: "partial" as const, notes: ["Stopped after 3 retries (HTTP 503)."] } : c));
    const again = planSlides(r, { maxScenes: Number.POSITIVE_INFINITY });
    expect(again.find((s) => s.scene === "intro")!.footnote).toMatch(/couldn't be read/);
  });

  it("shows no '+' or 'at least' anywhere when only mail is on and mail is complete", () => {
    const all = planSlides(mailOnlyCompleteReport());
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(all)).not.toMatch(/at least|\d\+/i);
  });
});

describe("summary numbers", () => {
  it("rounds a lower bound down, so '11+' never overstates 11.8", async () => {
    const { display } = await import("./summary");
    expect(display(11.8, { lowerBound: true, estimate: false }, "en-GB")).toBe("11+");
    expect(display(11.8, { lowerBound: false, estimate: false }, "en-GB")).toBe("12");
    expect(display(1440, { lowerBound: false, estimate: false }, "en-GB")).toBe("1,440");
  });
});
