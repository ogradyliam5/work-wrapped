import type { Event } from "@microsoft/microsoft-graph-types";
import { type MeetingRecord, type User, zonedStartOfDay } from "@workwrapped/schema";
import { personFromRecipient } from "../people";
import { toIanaTimeZone } from "../timezones";
import { dateTimeTimeZoneToIso, truncate } from "../util";
import { ceilingNote, query, type SourceContext, type SourceOutcome } from "./context";

const EVENT_SELECT = [
  "id",
  "iCalUId",
  "seriesMasterId",
  "type",
  "subject",
  "start",
  "end",
  "originalStartTimeZone",
  "isAllDay",
  "isCancelled",
  "isOrganizer",
  "responseStatus",
  "showAs",
  "organizer",
  "attendees",
  "isOnlineMeeting",
  "webLink",
  "categories",
];

const RESPONSES = new Set(["organizer", "accepted", "tentativelyAccepted", "declined", "notResponded", "none"]);
const SHOW_AS = new Set(["free", "tentative", "busy", "oof", "workingElsewhere", "unknown"]);
const TYPES = new Set(["singleInstance", "occurrence", "exception", "seriesMaster"]);
const ATTENDEE_TYPES = new Set(["required", "optional", "resource"]);

type Response = MeetingRecord["responseStatus"];

/**
 * All-day events are midnight-to-midnight wall-clock dates: interpret the date in the user's zone
 * (DST-safe via zonedStartOfDay) rather than as a UTC instant, so they never straddle two days.
 */
function allDayBound(value: Event["start"], userTimeZone: string): string | undefined {
  const date = value?.dateTime?.slice(0, 10);
  return date ? zonedStartOfDay(date, userTimeZone).toISOString() : undefined;
}

export function normaliseEvent(raw: Event, user: Pick<User, "id" | "mail" | "timeZone">, snippets: boolean): MeetingRecord | undefined {
  const isAllDay = !!raw.isAllDay;
  const start = isAllDay ? allDayBound(raw.start, user.timeZone) : dateTimeTimeZoneToIso(raw.start, (tz) => toIanaTimeZone(tz));
  const end = isAllDay ? allDayBound(raw.end, user.timeZone) : dateTimeTimeZoneToIso(raw.end, (tz) => toIanaTimeZone(tz));
  if (!raw.id || !start || !end) return undefined;
  const response = (raw.responseStatus?.response ?? "none") as Response;
  const record: MeetingRecord = {
    kind: "meeting",
    id: raw.id,
    type: (TYPES.has(raw.type ?? "") ? raw.type : "singleInstance") as MeetingRecord["type"],
    subject: raw.subject?.trim() || "(no subject)",
    start,
    end,
    isAllDay,
    isCancelled: !!raw.isCancelled,
    isOrganizer: !!raw.isOrganizer || response === "organizer",
    responseStatus: RESPONSES.has(response) ? response : "none",
    attendees: (raw.attendees ?? []).map((a) => {
      const p = personFromRecipient(user, a);
      const r = a.status?.response;
      return {
        ...p,
        ...(r && RESPONSES.has(r) ? { response: r as Response } : {}),
        ...(a.type && ATTENDEE_TYPES.has(a.type) ? { type: a.type as "required" | "optional" | "resource" } : {}),
        ...(a.type === "resource" ? { kind: "service" as const } : {}),
      };
    }),
    isOnlineMeeting: !!raw.isOnlineMeeting,
  };
  if (raw.iCalUId) record.iCalUId = raw.iCalUId;
  if (raw.seriesMasterId) record.seriesMasterId = raw.seriesMasterId;
  if (raw.originalStartTimeZone) {
    const tz = toIanaTimeZone(raw.originalStartTimeZone, "");
    if (tz) record.originalTimeZone = tz;
  }
  if (raw.showAs && SHOW_AS.has(raw.showAs)) record.showAs = raw.showAs as MeetingRecord["showAs"];
  if (raw.organizer?.emailAddress) record.organizer = personFromRecipient(user, raw.organizer);
  if (snippets && raw.bodyPreview) record.bodyPreview = truncate(raw.bodyPreview, 255);
  if (raw.webLink) record.webLink = raw.webLink;
  if (raw.categories?.length) record.categories = raw.categories;
  return record;
}

/**
 * GET /me/calendarView: expands recurring series into occurrences/exceptions for the window.
 * startDateTime/endDateTime carry explicit offsets (computed with zonedStartOfDay/zonedEndExclusive),
 * and responses are requested in UTC so every instant is unambiguous across DST changes.
 */
export async function fetchCalendar(ctx: SourceContext): Promise<SourceOutcome> {
  const fields = ctx.snippets ? [...EVENT_SELECT, "bodyPreview"] : EVENT_SELECT;
  const start =
    ctx.checkpoint.cursor ??
    `/me/calendarView${query({
      startDateTime: ctx.start.toISOString(),
      endDateTime: ctx.end.toISOString(),
      $select: fields.join(","),
      $top: ctx.limits.calendarPageSize,
    })}`;
  const headers = { Prefer: 'outlook.timezone="UTC"' };
  let count = 0;
  let truncated = false;
  for await (const page of ctx.client.pages<Event>(start, ctx.scopes, headers)) {
    const records: MeetingRecord[] = [];
    for (const raw of page.items) {
      const rec = normaliseEvent(raw, ctx.user, ctx.snippets);
      if (rec) records.push(rec);
    }
    ctx.checkpoint.cursor = page.nextLink;
    ctx.emit(records);
    count += records.length;
    if (page.nextLink && count >= ctx.limits.maxEvents) {
      truncated = true;
      ctx.note(`Stopped after ${count} events (limit maxEvents).`);
      break;
    }
    if (page.nextLink && ctx.timeUp()) {
      truncated = true;
      ctx.note(ceilingNote(ctx.limits));
      break;
    }
  }
  return { count, truncated, partial: false, exhaustive: !truncated };
}
