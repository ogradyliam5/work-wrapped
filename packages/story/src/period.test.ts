import { describe, expect, it } from "vitest";
import { periodWords } from "./period";

describe("periodWords", () => {
  it("talks about a calendar year as the year", () => {
    expect(periodWords({ kind: "calendar-year", label: "2026", end: "2026-12-06" })).toMatchObject({
      isYear: true,
      your: "your 2026",
      the: "2026",
      title: "2026",
      during: "this year",
      next: "2027",
    });
  });

  it("uses the person's own name for a period, in sentence case unless it's a proper name", () => {
    expect(periodWords({ kind: "custom", label: "Promotion period", name: "Promotion period", end: "2026-08-31" })).toMatchObject({
      isYear: false,
      bare: "promotion period",
      your: "your promotion period",
      title: "Promotion period",
      during: "in this period",
      next: "the months ahead",
    });
    expect(periodWords({ kind: "custom", label: "Atlas launch", name: "Atlas launch", end: "2026-08-31" }).your).toBe("your Atlas launch");
    expect(periodWords({ kind: "custom", label: "H1 review", name: "H1 review", end: "2026-06-30" }).your).toBe("your H1 review");
    expect(periodWords({ kind: "custom", label: "My secondment", name: "My secondment", end: "2026-06-30" }).your).toBe("your secondment");
  });

  it("reads plain date ranges and rolling periods naturally", () => {
    expect(periodWords({ kind: "custom", label: "March – August 2026", end: "2026-08-31" })).toMatchObject({ your: "your March – August 2026", the: "March – August 2026" });
    expect(periodWords({ kind: "custom", label: "the last 6 months", end: "2026-12-06" })).toMatchObject({ your: "your last 6 months", the: "the last 6 months", during: "over the last 6 months" });
    expect(periodWords({ kind: "rolling-12-months", label: "the last 12 months", end: "2026-12-06" })).toMatchObject({ isYear: true, your: "your last 12 months", title: "The last 12 months" });
  });

  it("keeps a proper name that starts with 'Project' as written", () => {
    const w = periodWords({ kind: "custom", label: "Project Atlas", name: "Project Atlas", end: "2026-08-31" });
    expect(w.your).toBe("your Project Atlas");
    expect(w.title).toBe("Project Atlas");
  });
});
