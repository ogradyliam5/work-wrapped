import { describe, expect, it } from "vitest";
import oldReport from "./fixtures/report-0.1.json";
import {
  FILE_FAMILIES,
  FileFamily,
  fileFamilyOf,
  IntelligencePatch,
  localParts,
  monthsBetween,
  stableId,
  appendAll,
  WrappedReport,
  WrappedSlide,
  zonedEndExclusive,
  zonedStartOfDay,
  firstNameOf,
} from "./index";

describe("util", () => {
  it("produces stable ids", () => {
    expect(stableId("evt", "a", "b")).toBe(stableId("evt", "a", "b"));
    expect(stableId("evt", "a", "b")).not.toBe(stableId("evt", "ab"));
  });

  it("resolves wall-clock parts across DST in Europe/Dublin", () => {
    // 2026-03-29 01:00Z is 02:00 IST (after the spring-forward at 01:00 UTC)
    expect(localParts("2026-03-29T01:30:00Z", "Europe/Dublin").hour).toBe(2);
    expect(localParts("2026-03-28T23:30:00Z", "Europe/Dublin").hour).toBe(23);
  });

  it("computes zoned day bounds", () => {
    expect(zonedStartOfDay("2026-07-01", "Europe/Dublin").toISOString()).toBe("2026-06-30T23:00:00.000Z");
    expect(zonedStartOfDay("2026-01-01", "Europe/Dublin").toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(zonedEndExclusive("2026-12-31", "America/New_York").toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });

  it("enumerates months", () => {
    expect(monthsBetween("2025-11-15", "2026-02-01")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("extracts first names", () => {
    expect(firstNameOf("Liam O'Grady")).toBe("Liam");
    expect(firstNameOf("O'Grady, Liam")).toBe("Liam");
  });
});

describe("contracts", () => {
  it("validates a slide", () => {
    const s = WrappedSlide.parse({
      id: "s1",
      order: 0,
      palette: "ember",
      headline: "Hi",
      scene: "intro",
      data: { firstName: "Liam", periodLabel: "2026", tagline: "Your work. Your impact. Your year." },
    });
    expect(s.scene).toBe("intro");
  });

  it("rejects patches that try to change metrics", () => {
    const bad = {
      schemaVersion: "1.0.0",
      patchId: "p1",
      reportId: "r1",
      basedOnVersion: 0,
      provider: "cowork",
      createdAt: "2026-12-01T00:00:00Z",
      operations: [{ op: "update-metric", metricId: "mail.sent", value: 9999 }],
    };
    expect(IntelligencePatch.safeParse(bad).success).toBe(false);
  });

  it("rejects unknown fields in event changes", () => {
    const bad = {
      schemaVersion: "1.0.0",
      patchId: "p1",
      reportId: "r1",
      basedOnVersion: 0,
      provider: "cowork",
      createdAt: "2026-12-01T00:00:00Z",
      operations: [{ op: "update-event", eventId: "e1", changes: { importance: 1 }, rationale: "x" }],
    };
    expect(IntelligencePatch.safeParse(bad).success).toBe(false);
  });
});

describe("file families", () => {
  it("maps extensions to friendly families, case-insensitively, defaulting to other", () => {
    expect(fileFamilyOf("Plan.docx")).toBe("word");
    expect(fileFamilyOf("Budget v2.XLSX ")).toBe("excel");
    expect(fileFamilyOf("data.csv")).toBe("excel");
    expect(fileFamilyOf("Deck.pptx")).toBe("powerpoint");
    expect(fileFamilyOf("Spec.PDF")).toBe("pdf");
    expect(fileFamilyOf("Notes.one")).toBe("onenote");
    expect(fileFamilyOf("Board.loop")).toBe("loop");
    expect(fileFamilyOf("Flow.vsdx")).toBe("visio");
    expect(fileFamilyOf("photo.jpeg")).toBe("image");
    expect(fileFamilyOf("demo.MP4")).toBe("video");
    for (const name of ["README", "archive.tar.gz", ".gitignore", "report.docx.bak", ""]) expect(fileFamilyOf(name), name).toBe("other");
  });

  it("assigns every extension to exactly one family", () => {
    const seen = new Map<string, string>();
    for (const f of FileFamily.options) {
      for (const ext of FILE_FAMILIES[f].extensions) {
        expect(seen.has(ext), `${ext} in ${seen.get(ext)} and ${f}`).toBe(false);
        seen.set(ext, f);
      }
    }
  });
});

describe("compatibility", () => {
  it("parses a report saved before 1.0 and defaults the new fields", () => {
    const r = WrappedReport.parse(oldReport);
    expect(r.period.name).toBeUndefined();
    expect(r.user.aliases ?? []).toEqual([]);
  });
});

describe("large arrays", () => {
  it("appendAll appends 300,000 items without overflowing the stack", () => {
    const items = Array.from({ length: 300_000 }, (_, i) => i);
    const target: number[] = [];
    expect(appendAll(target, items)).toBe(target);
    expect(target.length).toBe(300_000);
    expect(target.at(-1)).toBe(299_999);
  });
});

