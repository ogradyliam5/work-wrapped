import { describe, expect, it } from "vitest";
import { Metric } from "@workwrapped/schema";
import { generateDemoDataset } from "@workwrapped/demo-data";
import { computeMetrics } from "./metrics";
import { chat, dataset, file, mail, ME, meeting, person, task } from "./test/builders";

const sarah = person("sarah");
const tom = person("tom");
const bot = person("noreply", { kind: "bot", email: "noreply@contoso.com" });
const dl = person("allstaff", { kind: "group", email: "all-staff@contoso.com" });
const get = (ms: Metric[], id: string) => ms.find((m) => m.id === id);

describe("computeMetrics", () => {
  it("counts sent mail, people mail and automated mail separately", () => {
    const ds = dataset({
      mail: [
        mail({ at: "2026-02-02T10:00:00Z", subject: "Hi", to: [sarah] }),
        mail({ at: "2026-02-03T10:00:00Z", subject: "Re: Hi", from: sarah }),
        mail({ at: "2026-02-03T11:00:00Z", subject: "Your password", from: bot, isAutomated: true }),
        mail({ at: "2026-02-03T12:00:00Z", subject: "Timesheets", from: dl }),
        mail({ at: "2025-12-31T10:00:00Z", subject: "Last year", to: [sarah] }),
      ],
    });
    const ms = computeMetrics(ds);
    expect(get(ms, "mail.sent")?.value).toBe(1);
    expect(get(ms, "mail.received")?.value).toBe(1);
    expect(get(ms, "mail.received.automated")?.value).toBe(2);
    expect(get(ms, "mail.sent")?.breakdown?.["2026-02"]).toBe(1);
    for (const m of ms) expect(() => Metric.parse(m)).not.toThrow();
  });

  it("counts scheduled meetings, excluding cancelled/declined/all-day/OOF, and merges overlaps for hours", () => {
    const ds = dataset({
      meetings: [
        meeting({ start: "2026-03-02T09:00:00Z", minutes: 60, subject: "A", attendees: [sarah] }),
        meeting({ start: "2026-03-02T09:30:00Z", minutes: 60, subject: "B (double-booked)", attendees: [tom] }),
        meeting({ start: "2026-03-02T09:45:00Z", minutes: 15, subject: "C nested", attendees: [tom] }),
        meeting({ start: "2026-03-03T09:00:00Z", minutes: 60, subject: "Cancelled", cancelled: true }),
        meeting({ start: "2026-03-04T09:00:00Z", minutes: 60, subject: "Declined", response: "declined" }),
        meeting({ start: "2026-03-05T00:00:00Z", minutes: 24 * 60, subject: "Leave", allDay: true }),
        meeting({ start: "2026-03-06T09:00:00Z", minutes: 60, subject: "OOF block", showAs: "oof" }),
        meeting({ start: "2026-03-09T09:00:00Z", minutes: 30, subject: "Weekly", seriesMasterId: "s1", attendees: [sarah] }),
        meeting({ start: "2026-03-16T09:00:00Z", minutes: 30, subject: "Weekly", seriesMasterId: "s1", attendees: [sarah] }),
        meeting({ start: "2026-03-23T09:00:00Z", minutes: 30, subject: "Weekly", seriesMasterId: "s1", type: "seriesMaster" }),
        meeting({ start: "2026-03-24T09:00:00Z", minutes: 30, subject: "Mine", isOrganizer: true, attendees: [sarah] }),
      ],
    });
    const ms = computeMetrics(ds);
    expect(get(ms, "meetings.count")?.value).toBe(6);
    // 09:00-10:30 merged (1.5h) + 2 x 0.5h series + 0.5h = 3h
    expect(get(ms, "meetings.hours")?.value).toBe(3);
    expect(get(ms, "meetings.recurringSeries")?.value).toBe(1);
    expect(get(ms, "meetings.participants")?.value).toBe(2);
    expect(get(ms, "meetings.organised")?.value).toBe(1);
  });

  it("counts after-hours scheduled time in the user's zone across DST", () => {
    // 2026-07-01 17:30Z = 18:30 IST (after hours); 2026-01-05 17:30Z = 17:30 GMT (working hours)
    const ds = dataset({
      meetings: [
        meeting({ start: "2026-07-01T17:30:00Z", minutes: 60, subject: "Late call" }),
        meeting({ start: "2026-01-05T17:30:00Z", minutes: 30, subject: "Before six" }),
        meeting({ start: "2026-01-10T10:00:00Z", minutes: 30, subject: "Saturday" }),
      ],
    });
    const ms = computeMetrics(ds);
    expect(get(ms, "afterHours.scheduledMeetingHours")?.value).toBe(1.5);
    expect(get(ms, "afterHours.scheduledMeetings")?.value).toBe(2);
    const noWeekend = computeMetrics(ds, { preferences: { afterHours: { startHour: 18, endHour: 8, includeWeekends: false } } });
    expect(get(noWeekend, "afterHours.scheduledMeetingHours")?.value).toBe(1);
  });

  it("reports files as a lower bound when search-based, and counts completed tasks", () => {
    const ds = dataset({
      files: [
        file({ name: "a.docx", created: "2026-04-01T10:00:00Z", fromSearch: true }),
        file({ name: "b.docx", created: "2025-04-01T10:00:00Z", modified: "2026-04-02T10:00:00Z", createdByMe: false, fromSearch: true }),
        file({ name: "c.docx", created: "2025-04-01T10:00:00Z", modified: "2026-04-02T10:00:00Z", byMe: false, fromSearch: true }),
      ],
      tasks: [task({ title: "x", created: "2026-04-01T10:00:00Z", completed: "2026-04-03T10:00:00Z" }), task({ title: "y", created: "2026-04-01T10:00:00Z" })],
      coverage: { files: { status: "partial", exhaustive: false } },
    });
    const ms = computeMetrics(ds);
    expect(get(ms, "files.touched")?.value).toBe(2);
    expect(get(ms, "files.touched")?.completeness).toBe("lower-bound");
    expect(get(ms, "files.touched")?.definition).toMatch(/Microsoft Search, which can miss a few/);
    expect(get(ms, "files.created")?.value).toBe(1);
    expect(get(ms, "tasks.completed")?.value).toBe(1);
  });

  it("breaks the touched files down by location, type and top sites, never by file name", () => {
    const secret = (n: string) => `Secret ${n}`;
    const ds = dataset({
      files: [
        file({ name: `${secret("plan")}.docx`, created: "2026-03-01T10:00:00Z", fromSearch: true }),
        file({ name: `${secret("notes")}.DOCX`, created: "2026-03-02T10:00:00Z", site: "Atlas", fromSearch: true }),
        file({ name: `${secret("budget")}.xlsx`, created: "2026-04-01T10:00:00Z", site: "Atlas", fromSearch: true }),
        file({ name: `${secret("deck")}.pptx`, created: "2026-04-02T10:00:00Z", site: "Harbour", fromSearch: true }),
        { ...file({ name: `${secret("spec")}.pdf`, created: "2026-05-01T10:00:00Z", site: "Ops Team", fromSearch: true }), location: "teams" as const },
        file({ name: `${secret("board")}.loop`, created: "2026-05-02T10:00:00Z", fromSearch: true }),
        file({ name: `${secret("diagram")}.vsdx`, created: "2026-05-03T10:00:00Z", site: "Harbour", fromSearch: true }),
        file({ name: `${secret("photo")}.JPG`, created: "2026-06-01T10:00:00Z", fromSearch: true }),
        file({ name: `${secret("demo")}.mp4`, created: "2026-06-02T10:00:00Z", site: "Zeta", fromSearch: true }),
        file({ name: `${secret("notebook")}.one`, created: "2026-06-03T10:00:00Z", fromSearch: true }),
        file({ name: secret("readme"), created: "2026-07-01T10:00:00Z", fromSearch: true }),
        { ...file({ name: `${secret("blob")}.bin`, created: "2026-07-02T10:00:00Z", fromSearch: true }), location: "unknown" as const, siteName: "Ghost" },
        // Not touched: someone else's file, and one from last year.
        file({ name: `${secret("theirs")}.docx`, created: "2026-03-01T10:00:00Z", byMe: false, site: "Atlas", fromSearch: true }),
        file({ name: `${secret("old")}.xlsx`, created: "2025-03-01T10:00:00Z", modified: "2025-04-01T10:00:00Z", site: "Atlas", fromSearch: true }),
      ],
      coverage: { files: { status: "partial", exhaustive: false } },
    });
    const ms = computeMetrics(ds);
    const touched = get(ms, "files.touched")!;
    const byLocation = get(ms, "files.byLocation")!;
    const byType = get(ms, "files.byType")!;
    const sites = get(ms, "files.topSites")!;
    expect(touched.value).toBe(12);

    expect(byLocation.value).toBe(12);
    expect(byLocation.breakdown).toEqual({ onedrive: 5, sharepoint: 5, teams: 1, unknown: 1 });
    expect(byType.value).toBe(12);
    expect(byType.breakdown).toEqual({ word: 2, excel: 1, powerpoint: 1, pdf: 1, onenote: 1, loop: 1, visio: 1, image: 1, video: 1, other: 2 });
    for (const m of [byLocation, byType]) expect(Object.values(m.breakdown!).reduce((a, b) => a + b, 0)).toBe(touched.value);

    // Distinct SharePoint/Teams sites; top 3 by count, ties alphabetical. A site on an unknown location is not counted.
    expect(sites.value).toBe(4);
    expect(sites.breakdown).toEqual({ Atlas: 2, Harbour: 2, "Ops Team": 1 });
    expect(Object.keys(sites.breakdown!)).toEqual(["Atlas", "Harbour", "Ops Team"]);
    expect(sites.valueLabel).toBe("Atlas");

    for (const m of [byLocation, byType, sites]) {
      expect(m.completeness).toBe("lower-bound");
      expect(m.definition).toMatch(/Microsoft Search/);
      expect(m.sources).toEqual(["files"]);
      expect(() => Metric.parse(m)).not.toThrow();
      expect(JSON.stringify(m)).not.toMatch(/Secret/);
    }
  });

  it("counts files made with Copilot Chat or Cowork, and distinct Cowork tasks", () => {
    const chatFile = (name: string, at: string) => ({ ...file({ name, created: at }), folder: "Microsoft Copilot Chat Files", madeWith: "copilot-chat" as const });
    const coworkFile = (task: string, name: string, at: string, folder = task) => ({ ...file({ name, created: at }), folder, madeWith: "cowork" as const, coworkTask: task });
    const ds = dataset({
      files: [
        chatFile("Options paper.docx", "2026-02-01T10:00:00Z"),
        chatFile("Summary table.xlsx", "2026-03-01T10:00:00Z"),
        coworkFile("Board pack analysis", "Findings.md", "2026-04-01T10:00:00Z"),
        coworkFile("Board pack analysis", "Charts.xlsx", "2026-04-08T10:00:00Z", "outputs"),
        coworkFile("board pack analysis ", "Notes.docx", "2026-04-09T10:00:00Z"),
        coworkFile("Supplier review", "Scorecard.xlsx", "2026-05-01T10:00:00Z"),
        // Someone else's file in a Cowork folder (shared): not touched, but its task was active in the period.
        { ...coworkFile("Team retro prep", "Agenda.docx", "2026-06-01T10:00:00Z"), createdByMe: false, lastModifiedByMe: false },
        // Last year's task: outside the period.
        coworkFile("Old task", "Old.docx", "2025-06-01T10:00:00Z"),
        file({ name: "Plain.docx", created: "2026-02-03T10:00:00Z" }),
      ],
    });
    const ms = computeMetrics(ds);
    const ai = get(ms, "files.madeWithAi")!;
    expect(ai.value).toBe(6);
    expect(ai.breakdown).toEqual({ "copilot-chat": 2, cowork: 4 });
    expect(ai.definition).toMatch(/not how productive you were/);
    const tasks = get(ms, "cowork.tasks")!;
    expect(tasks.value).toBe(3); // "Board pack analysis" (case/space-insensitive), "Supplier review", "Team retro prep"
    expect(tasks.definition).toMatch(/not a measure of productivity/);
    for (const m of [ai, tasks]) expect(() => Metric.parse(m)).not.toThrow();
    expect(get(computeMetrics(dataset({ files: [file({ name: "a.docx", created: "2026-02-03T10:00:00Z" })] })), "files.madeWithAi")?.value).toBe(0);
  });

  it("reports file breakdowns as complete when files were enumerated, and omits them when files are unavailable", () => {
    const files = [file({ name: "a.docx", created: "2026-04-01T10:00:00Z" }), file({ name: "b.xlsx", created: "2026-04-02T10:00:00Z", site: "Atlas" })];
    const ms = computeMetrics(dataset({ files }));
    expect(get(ms, "files.byType")?.completeness).toBe("complete");
    expect(get(ms, "files.byType")?.definition).not.toMatch(/Search/);
    expect(get(ms, "files.topSites")?.value).toBe(1);
    const denied = computeMetrics(dataset({ files, coverage: { files: { status: "denied" } } }));
    for (const id of ["files.touched", "files.byLocation", "files.byType", "files.topSites", "files.madeWithAi", "cowork.tasks"]) expect(get(denied, id), id).toBeUndefined();
  });

  it("omits metrics whose only source is unavailable and marks multi-source metrics partial", () => {
    const ds = dataset({ mail: [mail({ at: "2026-02-02T10:00:00Z", subject: "Hi", to: [sarah] })], coverage: { calendar: { status: "denied" } } });
    const ms = computeMetrics(ds);
    expect(get(ms, "meetings.count")).toBeUndefined();
    expect(get(ms, "collaborators.total")?.completeness).toBe("partial");
  });

  it("does not treat a source the person chose not to include as missing data", () => {
    const ds = dataset({ mail: [mail({ at: "2026-02-02T10:00:00Z", subject: "Hi", to: [sarah] })] });
    const sources = { "mail-sent": true, "mail-received": true, calendar: true, "teams-chat": true, "teams-channel": false, files: true, planner: true, todo: true, transcript: false };
    const ms = computeMetrics(ds, { preferences: { sources } });
    expect(get(ms, "collaborators.total")?.completeness).not.toBe("partial");
  });

  it("marks no metric partial or lower-bound because optional sources are off", () => {
    const ds = generateDemoDataset();
    const sources = { "mail-sent": true, "mail-received": true, calendar: false, "teams-chat": false, "teams-channel": false, files: false, planner: false, todo: false, transcript: false };
    const ms = computeMetrics(ds, { preferences: { sources } });
    const mailMetrics = ms.filter((m) => m.sources.length > 0 && m.sources.every((s) => s === "mail-sent" || s === "mail-received"));
    expect(mailMetrics.length).toBeGreaterThan(0);
    for (const m of mailMetrics) expect(m.completeness, m.id).toBe("complete");
    expect(get(ms, "collaborators.total")?.completeness).toBe("complete");
  });

  it("derives activity units by month, weekday and peaks", () => {
    const ds = dataset({
      mail: [
        mail({ at: "2026-05-05T10:00:00Z", subject: "One", to: [sarah] }), // Tuesday
        mail({ at: "2026-05-12T10:00:00Z", subject: "Two", to: [sarah] }), // Tuesday
        mail({ at: "2026-06-04T10:00:00Z", subject: "Three", to: [sarah] }), // Thursday
      ],
      chats: [chat({ at: "2026-05-06T10:00:00Z", chatId: "c1", from: ME, members: [sarah], text: "hi" })],
      tasks: [task({ title: "t", created: "2026-05-01T10:00:00Z", completed: "2026-05-07T10:00:00Z" })],
    });
    const ms = computeMetrics(ds);
    const byMonth = get(ms, "activity.byMonth")!;
    expect(byMonth.value).toBe(5);
    expect(byMonth.breakdown?.["2026-05"]).toBe(4);
    expect(Object.keys(byMonth.breakdown!)).toHaveLength(12);
    expect(get(ms, "activity.peakMonth")?.valueLabel).toBe("May 2026");
    expect(get(ms, "activity.peakWeekday")?.valueLabel).toBe("Tuesday");
    expect(get(ms, "activity.byWeekday")?.breakdown?.Tuesday).toBe(2);
    expect(get(ms, "activity.byQuarter")?.breakdown?.["2026-Q2"]).toBe(5);
  });
});
