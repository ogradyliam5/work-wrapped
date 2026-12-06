import { describe, expect, it } from "vitest";
import { classifyPerson } from "./people";
import { normaliseEvent } from "./sources/calendar";
import { normaliseDriveItem } from "./sources/files";
import { normaliseMessage } from "./sources/mail";
import { normalisePlannerTask, normaliseTodoTask } from "./sources/tasks";
import { normaliseChannelMessage, normaliseChatMessage } from "./sources/teams";
import { calendarEvent, chatMessage, driveItemHit, ME, plannerTask, receivedMessage, sentMessage, systemEventMessage, todoTask } from "./testing/fixtures";
import { toIanaTimeZone } from "./timezones";
import { stripHtml } from "./util";

describe("mail normalisation", () => {
  it("maps a sent message (metadata + snippet)", () => {
    const r = normaliseMessage(sentMessage("m1", "2026-03-30T08:15:00Z") as never, "sent", ME, true);
    expect(r).toMatchObject({ kind: "mail", id: "m1", direction: "sent", sentAt: "2026-03-30T08:15:00.000Z", subject: "Q3 roadmap review – Contoso Atlas" });
    expect(r?.from.isMe).toBe(true);
    expect(r?.to[0]).toMatchObject({ name: "Adele Vance", email: "AdeleV@contoso.com", kind: "person" });
    expect(r?.cc[0]?.kind).toBe("group");
    expect(r?.bodyPreview).toContain("Atlas go-live");
  });

  it("drops bodyPreview in metadata-only mode and flags automated senders", () => {
    const r = normaliseMessage(receivedMessage("m2", "2026-03-30T09:00:00Z", { name: "Microsoft Planner", address: "noreply@planner.office365.com" }) as never, "received", ME, false);
    expect(r?.bodyPreview).toBeUndefined();
    expect(r?.from.kind).toBe("bot");
    expect(r?.isAutomated).toBe(true);
  });
});

describe("calendar normalisation", () => {
  it("keeps UTC instants for timed events and maps Windows original zones to IANA", () => {
    const r = normaliseEvent(calendarEvent("e1", "2026-03-30T08:00:00.0000000", "2026-03-30T09:00:00.0000000") as never, ME, false);
    expect(r).toMatchObject({ start: "2026-03-30T08:00:00.000Z", end: "2026-03-30T09:00:00.000Z", originalTimeZone: "Europe/London", isOrganizer: true, responseStatus: "organizer", type: "occurrence" });
    expect(r?.attendees.find((a) => a.type === "resource")?.kind).toBe("service");
    expect(r?.bodyPreview).toBeUndefined();
  });

  it("anchors all-day events to local midnight in the user's zone (DST-aware)", () => {
    const r = normaliseEvent(calendarEvent("e2", "2026-07-14T00:00:00.0000000", "2026-07-15T00:00:00.0000000", { isAllDay: true }) as never, ME, true);
    // Europe/Dublin is UTC+1 in July
    expect(r?.start).toBe("2026-07-13T23:00:00.000Z");
    expect(r?.end).toBe("2026-07-14T23:00:00.000Z");
  });

  it("converts non-UTC dateTimeTimeZone values across DST", () => {
    const r = normaliseEvent(calendarEvent("e3", "2026-03-29T09:00:00.0000000", "2026-03-29T10:00:00.0000000", { start: { dateTime: "2026-03-29T09:00:00.0000000", timeZone: "GMT Standard Time" }, end: { dateTime: "2026-03-28T09:00:00.0000000", timeZone: "Europe/London" } }) as never, ME, false);
    expect(r?.start).toBe("2026-03-29T08:00:00.000Z"); // BST began 01:00 UTC that day
    expect(r?.end).toBe("2026-03-28T09:00:00.000Z"); // still GMT the day before
  });
});

describe("Teams normalisation", () => {
  const chat = { id: "19:abc@thread.v2", chatType: "group" as const, topic: "Atlas squad" };

  it("strips HTML to plain text and records isFromMe", () => {
    const r = normaliseChatMessage(chatMessage("1", "2026-05-01T10:00:00Z", { id: ME.id, displayName: "Megan Bowen" }, "<p>Shipped <b>Atlas</b> &amp; closed the incident<br>🎉</p>") as never, chat, ME, true, 280);
    expect(r?.text).toBe("Shipped Atlas & closed the incident\n🎉");
    expect(r?.isFromMe).toBe(true);
    expect(r?.topic).toBe("Atlas squad");
  });

  it("skips system event messages and drops text in metadata-only mode", () => {
    expect(normaliseChatMessage(systemEventMessage("2", "2026-05-01T10:00:00Z") as never, chat, ME, true, 280)).toBeUndefined();
    const r = normaliseChatMessage(chatMessage("3", "2026-05-01T10:00:00Z", { id: "x", displayName: "Adele Vance" }, "secret") as never, chat, ME, false, 280);
    expect(r?.text).toBeUndefined();
  });

  it("classifies application senders (bots, workflows) in channels", () => {
    const msg = { ...chatMessage("4", "2026-05-01T10:00:00Z", null, "Build passed"), from: { application: { id: "app1", displayName: "Azure DevOps" }, user: null } };
    const r = normaliseChannelMessage(msg as never, { teamId: "t", channelId: "c", teamName: "Atlas", channelName: "General" }, ME, true, 280);
    expect(r?.from.kind).toBe("bot");
    expect(r?.isFromMe).toBe(false);
  });
});

describe("files and tasks normalisation", () => {
  it("maps a search driveItem hit as a search-sourced file", () => {
    const hit = driveItemHit("f1", "Atlas cutover plan.docx", "2026-03-02T10:00:00Z", { displayName: "Adele Vance", email: "AdeleV@contoso.com" }, "https://contoso.sharepoint.com/sites/Atlas/Shared%20Documents/Atlas%20cutover%20plan.docx");
    const r = normaliseDriveItem(hit.resource as never, ME);
    expect(r).toMatchObject({ id: "f1", location: "sharepoint", siteName: "Atlas", createdByMe: true, lastModifiedByMe: false, fromSearch: true, path: "/sites/Atlas/Shared Documents" });
  });

  it("maps Planner and To Do tasks", () => {
    expect(normalisePlannerTask(plannerTask("p1") as never, "Atlas plan")).toMatchObject({ source: "planner", status: "completed", completedAt: "2026-02-27T16:00:00.000Z", containerName: "Atlas plan" });
    expect(normalisePlannerTask(plannerTask("p2", { percentComplete: 50, completedDateTime: null }) as never)?.status).toBe("inProgress");
    const t = normaliseTodoTask(todoTask("t1") as never, "Tasks");
    expect(t).toMatchObject({ source: "todo", status: "completed", completedAt: "2026-04-03T00:00:00.000Z", dueAt: "2026-04-04T23:00:00.000Z" });
  });
});

describe("people heuristics", () => {
  it.each([
    [{ email: "no-reply@sharepointonline.com", name: "SharePoint Online" }, "bot"],
    [{ email: "noreply@contoso.com", name: "Contoso" }, "bot"],
    [{ email: "MAILER-DAEMON@contoso.com", name: "Mail Delivery Subsystem" }, "bot"],
    [{ email: "postmaster@contoso.com", name: "Postmaster" }, "bot"],
    [{ email: "notifications@github.com", name: "GitHub" }, "bot"],
    [{ email: "svc-backup@contoso.com", name: "Backup Service" }, "service"],
    [{ email: "all-staff@contoso.com", name: "All Staff" }, "group"],
    [{ email: "atlas-dl@contoso.com", name: "Atlas DL" }, "group"],
    [{ email: "AdeleV@contoso.com", name: "Adele Vance" }, "person"],
    [{ email: "nora.allen@contoso.com", name: "Nora Allen" }, "person"],
    [{ name: "Workflows", isApplication: true }, "bot"],
  ])("%o -> %s", (input, kind) => {
    expect(classifyPerson(input)).toBe(kind);
  });
});

describe("helpers", () => {
  it("maps Windows and IANA zone names", () => {
    expect(toIanaTimeZone("GMT Standard Time")).toBe("Europe/London");
    expect(toIanaTimeZone("Pacific Standard Time")).toBe("America/Los_Angeles");
    expect(toIanaTimeZone("Europe/Dublin")).toBe("Europe/Dublin");
    expect(toIanaTimeZone("tzone://Microsoft/Utc")).toBe("UTC");
    expect(toIanaTimeZone("Not A Zone")).toBe("UTC");
  });

  it("strips Teams HTML", () => {
    expect(stripHtml('<div><at id="0">Adele</at> please review <a href="https://x">this</a></div><attachment id="1"></attachment>')).toBe("Adele please review this");
  });
});
