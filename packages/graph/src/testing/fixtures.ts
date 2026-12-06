/**
 * Realistic Graph payloads modelled on the Microsoft Learn response examples
 * (user-list-messages, calendar-list-calendarview, chat-list-messages, search-query driveItem,
 * planneruser-list-tasks, todotasklist-list-tasks). Ids shortened for readability.
 */
import type { User, UserPreferences } from "@workwrapped/schema";

export const ME: User = {
  id: "8ea0e38b-efb3-4757-924a-5f94061cf8c2",
  displayName: "Megan Bowen",
  firstName: "Megan",
  mail: "MeganB@contoso.com",
  timeZone: "Europe/Dublin",
  locale: "en-GB",
  homeDomains: ["contoso.com"],
};

export function prefs(overrides: Partial<UserPreferences> = {}): UserPreferences {
  return {
    userId: ME.id,
    sources: { "mail-sent": true, "mail-received": true, calendar: true, "teams-chat": true, "teams-channel": false, files: true, planner: true, todo: true, transcript: false },
    contentAccess: "metadata-and-snippets",
    excludedPeople: [],
    excludedKeywords: [],
    projectAliases: [],
    afterHours: { startHour: 18, endHour: 8, includeWeekends: true },
    showArchetype: true,
    showLookingAhead: true,
    invitationOptOut: false,
    ...overrides,
  };
}

export const sentMessage = (id: string, sentDateTime: string, extra: Record<string, unknown> = {}) => ({
  "@odata.etag": 'W/"CQAAABYAAADHcgC8Hl9tRZ/hc1wEUs1TAAAwR4Hg"',
  id,
  createdDateTime: sentDateTime,
  lastModifiedDateTime: sentDateTime,
  receivedDateTime: sentDateTime,
  sentDateTime,
  hasAttachments: false,
  subject: "Q3 roadmap review – Contoso Atlas",
  bodyPreview: "Hi Adele, attached are the final numbers for the Atlas go-live.",
  importance: "normal",
  conversationId: "AAQkAGUAAAwTW09AAAQAPHx0RmBEMtJu6k0q-Gq6eg=",
  isDraft: false,
  webLink: `https://outlook.office365.com/owa/?ItemID=${id}&exvsurl=1&viewmodel=ReadMessageItem`,
  from: { emailAddress: { name: "Megan Bowen", address: "MeganB@contoso.com" } },
  toRecipients: [{ emailAddress: { name: "Adele Vance", address: "AdeleV@contoso.com" } }],
  ccRecipients: [{ emailAddress: { name: "Atlas Team", address: "atlas-team@contoso.com" } }],
  categories: [],
  parentFolderId: "sent-folder-id",
  ...extra,
});

export const receivedMessage = (id: string, receivedDateTime: string, from: { name: string; address: string }, extra: Record<string, unknown> = {}) => ({
  ...sentMessage(id, receivedDateTime),
  subject: "RE: Atlas go-live",
  from: { emailAddress: from },
  toRecipients: [{ emailAddress: { name: "Megan Bowen", address: "MeganB@contoso.com" } }],
  ccRecipients: [],
  parentFolderId: "inbox-folder-id",
  ...extra,
});

export const calendarEvent = (id: string, start: string, end: string, extra: Record<string, unknown> = {}) => ({
  "@odata.etag": 'W/"ZlnW4RIAV06KYYwlrfNZvQAAKGWwbw=="',
  id,
  subject: "Atlas launch readiness",
  bodyPreview: "Final go/no-go for the Atlas launch.",
  isAllDay: false,
  isCancelled: false,
  isOrganizer: true,
  responseStatus: { response: "organizer", time: "0001-01-01T00:00:00Z" },
  showAs: "busy",
  type: "occurrence",
  seriesMasterId: "AAMkAGI1AAAt9AHjAAA=",
  iCalUId: "040000008200E00074C5B7101A82E00807E20009000000002D1D0A8B9BE3D4010000000000000000100000002D24C6CC8B0EC54FB3D3E2D3D3B0A8F0",
  originalStartTimeZone: "GMT Standard Time",
  start: { dateTime: start, timeZone: "UTC" },
  end: { dateTime: end, timeZone: "UTC" },
  isOnlineMeeting: true,
  organizer: { emailAddress: { name: "Megan Bowen", address: "MeganB@contoso.com" } },
  attendees: [
    { type: "required", status: { response: "accepted", time: "2026-03-20T10:00:00Z" }, emailAddress: { name: "Adele Vance", address: "AdeleV@contoso.com" } },
    { type: "resource", status: { response: "accepted", time: "2026-03-20T10:00:00Z" }, emailAddress: { name: "Conf Room Adams", address: "Adams@contoso.com" } },
  ],
  webLink: `https://outlook.office365.com/owa/?itemid=${id}&exvsurl=1&path=/calendar/item`,
  categories: [],
  ...extra,
});

export const chatMessage = (id: string, createdDateTime: string, from: { id: string; displayName: string } | null, content: string, extra: Record<string, unknown> = {}) => ({
  id,
  replyToId: null,
  etag: id,
  messageType: "message",
  createdDateTime,
  lastModifiedDateTime: createdDateTime,
  lastEditedDateTime: null,
  deletedDateTime: null,
  subject: null,
  summary: null,
  chatId: "19:2da4c29f6d7041eca70b638b43d45437@thread.v2",
  importance: "normal",
  locale: "en-us",
  webUrl: null,
  channelIdentity: null,
  policyViolation: null,
  eventDetail: null,
  from: from ? { application: null, device: null, user: { "@odata.type": "#microsoft.graph.teamworkUserIdentity", id: from.id, displayName: from.displayName, userIdentityType: "aadUser" } } : null,
  body: { contentType: "html", content },
  attachments: [],
  mentions: [],
  reactions: [],
  ...extra,
});

export const systemEventMessage = (id: string, createdDateTime: string) => ({
  ...chatMessage(id, createdDateTime, null, "<systemEventMessage/>"),
  messageType: "systemEventMessage",
  eventDetail: { "@odata.type": "#microsoft.graph.membersAddedEventMessageDetail", visibleHistoryStartDateTime: "0001-01-01T00:00:00Z", members: [] },
});

export const driveItemHit = (id: string, name: string, lastModifiedDateTime: string, modifiedBy: { displayName: string; email: string }, webUrl: string) => ({
  hitId: id,
  rank: 1,
  summary: "",
  resource: {
    "@odata.type": "#microsoft.graph.driveItem",
    id,
    name,
    size: 31244,
    webUrl,
    createdDateTime: "2026-02-03T09:00:00Z",
    lastModifiedDateTime,
    createdBy: { user: { displayName: "Megan Bowen", email: "MeganB@contoso.com" } },
    lastModifiedBy: { user: modifiedBy },
    parentReference: { driveId: "b!xyz", siteId: "contoso.sharepoint.com,abc,def" },
  },
});

export const plannerTask = (id: string, extra: Record<string, unknown> = {}) => ({
  "@odata.etag": 'W/"JzEtVGFzayAgQEBAQEBAQEBAQEBAQEBAWCc="',
  planId: "xqQg5FS2LkCp935s-FIFm2QAFkHM",
  bucketId: "gcrYAaAkgU2EQUvpkNNXLGQAGTtu",
  title: "Atlas cut-over runbook",
  orderHint: "8586953930364635807",
  assigneePriority: "",
  percentComplete: 100,
  startDateTime: null,
  createdDateTime: "2026-02-10T10:00:00Z",
  dueDateTime: "2026-03-01T00:00:00Z",
  hasDescription: false,
  previewType: "automatic",
  completedDateTime: "2026-02-27T16:00:00Z",
  completedBy: { user: { displayName: null, id: ME.id } },
  referenceCount: 0,
  checklistItemCount: 0,
  activeChecklistItemCount: 0,
  conversationThreadId: null,
  id,
  createdBy: { user: { displayName: null, id: ME.id } },
  appliedCategories: {},
  assignments: {},
  ...extra,
});

export const todoTask = (id: string, extra: Record<string, unknown> = {}) => ({
  "@odata.etag": 'W/"xzyPKP0BiUGgld+lMKXwbQAAgdhkVw=="',
  importance: "normal",
  isReminderOn: false,
  status: "completed",
  title: "Book Atlas retro",
  createdDateTime: "2026-04-02T08:00:00Z",
  lastModifiedDateTime: "2026-04-03T08:00:00Z",
  hasAttachments: false,
  categories: [],
  id,
  body: { content: "", contentType: "text" },
  completedDateTime: { dateTime: "2026-04-03T00:00:00.0000000", timeZone: "UTC" },
  dueDateTime: { dateTime: "2026-04-05T00:00:00.0000000", timeZone: "GMT Standard Time" },
  ...extra,
});
