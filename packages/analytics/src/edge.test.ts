import { describe, expect, it } from "vitest";
import { WrappedReport } from "@workwrapped/schema";
import { analyse } from "./analyse";
import { dataset, mail, meeting, person } from "./test/builders";

describe("edge cases", () => {
  it("handles an empty dataset", () => {
    const r = analyse(dataset());
    expect(() => WrappedReport.parse(r)).not.toThrow();
    expect(r.projects).toEqual([]);
    expect(r.events).toEqual([]);
    expect(r.funnel.rawRecords).toBe(0);
  });

  it("uses the user's time zone for months and after-hours (America/Los_Angeles)", () => {
    const sam = person("sam");
    // 2026-02-01T05:00Z is 31 Jan 21:00 in Los Angeles.
    const ds = dataset({ timeZone: "America/Los_Angeles", mail: [mail({ at: "2026-02-01T05:00:00Z", subject: "Hello", to: [sam] })], meetings: [meeting({ start: "2026-02-03T03:00:00Z", subject: "Late", attendees: [sam] })] });
    const r = analyse(ds);
    expect(r.metrics.find((m) => m.id === "mail.sent")?.breakdown?.["2026-01"]).toBe(1);
    expect(r.metrics.find((m) => m.id === "afterHours.scheduledMeetings")?.value).toBe(1);
    expect(() => WrappedReport.parse(r)).not.toThrow();
  });

  it("honours a fixed clock and ids for determinism", () => {
    const r = analyse(dataset(), { now: "2026-12-01T00:00:00Z", runId: "run-1", reportId: "rep-1" });
    expect(r.generatedAt).toBe("2026-12-01T00:00:00.000Z");
    expect(r.runId).toBe("run-1");
    expect(r.reportId).toBe("rep-1");
  });
});
