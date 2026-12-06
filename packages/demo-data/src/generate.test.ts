import { describe, expect, it } from "vitest";
import { Dataset } from "@workwrapped/schema";
import { CAST, generateDemoDataset, DEMO_COWORK_TASKS, DEMO_GROUND_TRUTH } from "./index";

describe("generateDemoDataset", () => {
  const ds = generateDemoDataset();

  it("is schema-valid", () => {
    expect(() => Dataset.parse(ds)).not.toThrow();
  });

  it("is deterministic", () => {
    const again = generateDemoDataset();
    expect(again.mail.length).toBe(ds.mail.length);
    expect(again.mail[100]?.subject).toBe(ds.mail[100]?.subject);
  });

  it("has a realistic year of volume", () => {
    const total = ds.mail.length + ds.meetings.length + ds.chats.length + ds.channelMessages.length + ds.files.length + ds.tasks.length;
    expect(total).toBeGreaterThan(8000);
    expect(ds.mail.filter((m) => m.direction === "sent").length).toBeGreaterThan(600);
    expect(ds.meetings.some((m) => m.isAllDay)).toBe(true);
    expect(ds.meetings.some((m) => m.isCancelled)).toBe(true);
    expect(ds.meetings.some((m) => m.responseStatus === "declined")).toBe(true);
  });

  it("keeps everything inside the period", () => {
    for (const m of ds.mail) expect(m.sentAt >= "2026-01-01" && m.sentAt <= "2026-12-06").toBe(true);
  });

  it("plants ground-truth signals", () => {
    expect(DEMO_GROUND_TRUTH.achievements.length).toBeGreaterThanOrEqual(10);
    expect(DEMO_GROUND_TRUTH.traps.length).toBeGreaterThanOrEqual(5);
    expect(ds.mail.some((m) => m.subject === "Atlas portal is live in production")).toBe(true);
  });

  it("keeps the Copilot pilot crew out of everything before the project starts in July", () => {
    const emails = new Set(DEMO_GROUND_TRUTH.newCollaboratorKeys.map((k) => CAST.find((m) => m.key === k)!.email));
    const involves = (ps: Array<{ email?: string }>) => ps.some((p) => p.email && emails.has(p.email));
    const before = "2026-07-01";
    expect(ds.mail.filter((m) => m.sentAt < before && involves([m.from, ...m.to, ...m.cc]))).toEqual([]);
    expect(ds.chats.filter((c) => c.sentAt < before && involves([c.from, ...(c.members ?? [])]))).toEqual([]);
    expect(ds.meetings.filter((m) => m.start < before && involves([...(m.organizer ? [m.organizer] : []), ...m.attendees]))).toEqual([]);
    // ...and they do appear later, through the pilot.
    for (const e of emails) expect(ds.mail.some((m) => [m.from, ...m.to].some((p) => p.email === e))).toBe(true);
  });

  it("plants weak-evidence research scenarios", () => {
    expect(DEMO_GROUND_TRUTH.researchCandidates.length).toBeGreaterThanOrEqual(3);
    expect(DEMO_GROUND_TRUTH.researchCandidates.length).toBeLessThanOrEqual(5);
    // They never count as ground-truth achievements or traps.
    const keys = new Set(DEMO_GROUND_TRUTH.researchCandidates.map((r) => r.key));
    expect(DEMO_GROUND_TRUTH.achievements.some((a) => keys.has(a.eventKey))).toBe(false);
    expect(DEMO_GROUND_TRUTH.traps.some((t) => keys.has(t.key))).toBe(false);
    // The subject-only message really has no preview, even with snippet access.
    const board = ds.mail.find((m) => m.subject === "Board approved €1.2m for Lakehouse phase 2")!;
    expect(board).toBeDefined();
    expect(board.bodyPreview).toBeUndefined();
    expect(ds.chats.some((c) => c.text === "Atlas cut support costs by about a third this year")).toBe(true);
  });

  it("supports metadata-only mode", () => {
    const meta = generateDemoDataset({ contentAccess: "metadata-only", scale: 0.2 });
    expect(meta.mail.every((m) => m.bodyPreview === undefined)).toBe(true);
  });

  it("includes Copilot Chat and Cowork output in OneDrive, labelled the way acquisition labels it", () => {
    const chat = ds.files.filter((f) => f.madeWith === "copilot-chat");
    expect(chat.length).toBeGreaterThanOrEqual(3);
    for (const f of chat) {
      expect(f.folder).toBe("Microsoft Copilot Chat Files");
      expect(f.location).toBe("onedrive");
      expect(f.coworkTask).toBeUndefined();
    }
    const cowork = ds.files.filter((f) => f.madeWith === "cowork");
    expect(new Set(cowork.map((f) => f.coworkTask))).toEqual(new Set(DEMO_COWORK_TASKS.map((t) => t.task)));
    for (const f of cowork) {
      expect(f.path).toContain(`/Documents/Cowork/Tasks/${f.coworkTask}`);
      expect(f.path.split("/").pop()).toBe(f.folder);
      expect(f.createdByMe && f.lastModifiedByMe).toBe(true);
    }
    expect(cowork.some((f) => f.folder === "outputs")).toBe(true);
  });
});
