# WorkWrapped metrics — definitions

Every number in a WorkWrapped report is a `Metric` produced by `computeMetrics()` in
`@workwrapped/analytics` (deterministic). Each metric carries its own plain-language
`definition`, a `calculation`, the `sources` it depends on, a `completeness` flag and, where useful, a
`breakdown`. This page is the reference for all of them.

## Principles

- **Your time zone.** Months, weekdays, hours and "after hours" are evaluated in `dataset.user.timeZone`
  (DST-correct, via the shared `localParts`). The period is `[start 00:00, end+1 00:00)` local time.
- **Counts, not judgements.** Nothing here measures productivity or ranks people. Message volume is
  never treated as productivity; meeting figures describe what was *scheduled*, never attendance.
- **Honest completeness.**
  - `complete` — every source was enumerated exhaustively.
  - `lower-bound` — a source is partial, search-based (`exhaustive: false`, `fromSearch`) or has a
    retention gap; the true value can only be higher.
  - `partial` — one of several contributing sources was denied, unavailable or failed. A source the
    person turned off isn't a gap: the story covers what they picked, and "How we counted" lists it.
  - `partial` and `lower-bound` read differently in the story. "At least" is only for a real gap: a
    source that stopped partway (the 30-minute reading ceiling), lost history to retention, or was
    refused. A count that is a lower bound only because it comes from search (files) is exact as far
    as search goes, so it isn't marked "at least": the files scene says once that "Files are found
    through Microsoft Search, which can miss a few, so the real number may be slightly higher".
  - A metric whose only source is unavailable is **omitted**, never reported as zero.
- **Exclusions.** Drafts are ignored. Disabled sources (preferences) are ignored. When no explicit
  `preferences.sources` are passed, every source present in the dataset is used (acquisition already
  applied the user's choices).

## Definitions used by several metrics

**Counted (scheduled) meeting** — a calendar event that is not cancelled, not declined by you, not
all-day, not shown as out-of-office, and not a series master. Each occurrence of a recurring series counts
individually. Duplicates are removed by id and by `iCalUId + start`.

**Activity unit** — one message you sent (email, Teams chat message, channel post), one counted meeting
you organised or accepted (incl. tentatively), one file you last modified (or created, if someone else
modified it last), or one task you completed. Activity units describe *rhythm*, not productivity.

**Direct interaction** (collaboration) — with a real person, as decided by the shared participant rules
([analytics.md](analytics.md#who-counts-as-a-person)): never bots, meeting notetakers, services, role or
shared mailboxes, lists, organisations, test accounts, your own other accounts, or people you excluded:
- 1:1 mail (either direction) and being on the **To** line of a small thread (≤ 6 recipients);
  Cc-only does not count;
- replies in a mail thread you took part in (≤ 15 recipients);
- 1:1 chats, and small group chats (≤ 7 members; ≤ 16 if you also post in that chat);
- meetings with ≤ 8 attendees (including you) that you organised or accepted;
- explicit Teams channel replies to/from you.
Anything addressed to a distribution list, and meetings over 15 people, are never direct.

## Metric reference

| id | unit | definition (short) | sources | completeness |
|---|---|---|---|---|
| `mail.sent` | count | Retained sent emails (no drafts). Breakdown: month. | mail-sent | coverage |
| `mail.received` | count | Received emails from people in measured folders; automated/bot/DL mail excluded. Breakdown: month. | mail-received | coverage |
| `mail.received.automated` | count | Received mail from bots, services, no-reply, newsletters, distribution lists (`isAutomated` or sender heuristics). | mail-received | coverage |
| `chat.sent` | count | Teams chat messages you sent (system messages excluded). Breakdown: month. | teams-chat | coverage |
| `chat.conversations` | count | Distinct Teams chats with ≥ 1 message in the period. Breakdown: chat type. | teams-chat | coverage |
| `channel.posts` | count | Channel posts/replies you made. Breakdown: month. | teams-channel | coverage |
| `meetings.count` | count | Counted scheduled meetings (see above). Breakdown: month. | calendar | coverage |
| `meetings.hours` | hours | Union of counted meeting intervals, clipped to the period — overlaps and double-bookings merged, never double counted. Breakdown: month (by interval start). | calendar | coverage |
| `meetings.organised` | count | Counted meetings you organised. | calendar | coverage |
| `meetings.participants` | people | Distinct people (not rooms/groups/bots, not you) invited to counted meetings. | calendar | coverage |
| `meetings.recurringSeries` | count | Distinct `seriesMasterId` among counted meetings. | calendar | coverage |
| `collaborators.total` | people | People with ≥ 1 direct interaction in the period. | mail, chat, calendar, channel | combined |
| `collaborators.new` | people | First direct interaction inside the period **and** not seen at all (direct or indirect) in the first 30 days of retained data (`thresholds.newCollaboratorBaselineDays`). Breakdown: month of first interaction. | as above | combined |
| `collaborators.frequent` | people | Direct interaction in ≥ max(2, ⌈period months / 2⌉) distinct months. | as above | combined |
| `collaborators.longestStreak` | weeks | Longest run of consecutive local weeks with ≥ 1 direct interaction with the same person; `valueLabel` = that person; breakdown = top 5. | as above | combined |
| `activity.byMonth` | count | Total activity units; breakdown keyed `YYYY-MM` (all period months, zero-filled). | sent mail/chat/channel, calendar, files, planner, todo | combined |
| `activity.byQuarter` | count | Activity units by `YYYY-Qn`. | as above | combined |
| `activity.byWeekday` | count | Activity units by weekday name (`Monday` … `Sunday`). | as above | combined |
| `activity.peakMonth` | month | Month number (1–12) with the most units; `valueLabel` e.g. "May 2026". Ties: earliest. | as above | combined |
| `activity.peakWeekday` | weekday | 0 = Sunday … 6 = Saturday; `valueLabel` e.g. "Tuesday". | as above | combined |
| `files.created` | count | Distinct files you created in the period. Search-based, so it can miss a few. | files | lower-bound if search |
| `files.touched` | count | Distinct files you created in the period or whose latest modification in the period was yours. Only the last modifier is visible. `valueLabel` gives the last-modified-by-you count. Breakdown: month. | files | lower-bound if search |
| `files.byLocation` | count | The `files.touched` set by location. Breakdown keyed `onedrive` / `sharepoint` / `teams` / `unknown` (all four, zero-filled). | files | lower-bound if search |
| `files.byType` | count | The `files.touched` set by file family (see below). Breakdown keyed `word` / `excel` / `powerpoint` / `pdf` / `onenote` / `loop` / `visio` / `image` / `video` / `other` (all ten, zero-filled). | files | lower-bound if search |
| `files.topSites` | count | Distinct SharePoint/Teams `siteName`s among the `files.touched` set. Breakdown: the top 3 sites by file count (ties alphabetical); `valueLabel` = the top site. Site names only, never file names. | files | lower-bound if search |
| `files.madeWithAi` | count | Files in the `files.touched` set that Microsoft 365 Copilot Chat or Cowork produced (`FileRecord.madeWith`, recognised by where those tools save files). Breakdown: `copilot-chat` / `cowork`. Tool usage, never productivity. | files | lower-bound if search |
| `cowork.tasks` | count | Distinct Cowork tasks (`FileRecord.coworkTask`, case-insensitive) with a file created or changed in the period. A count of pieces of work, never productivity. | files | lower-bound if search |
| `tasks.completed` | count | Planner and To Do tasks completed in the period. Breakdown: planner/todo. | planner, todo | coverage |
| `afterHours.scheduledMeetingHours` | hours | Minutes of the merged meeting intervals falling outside your working hours (`preferences.afterHours`: before `endHour`, from `startHour`, plus weekends if `includeWeekends`), local time. Scheduled time, not when you worked. | calendar | coverage |
| `afterHours.scheduledMeetings` | count | Counted meetings whose scheduled start is after-hours. | calendar | coverage |

Canonical ids consumed by `@workwrapped/story`: `mail.sent`, `chat.sent`, `channel.posts`,
`meetings.count`, `meetings.hours`, `meetings.recurringSeries`, `meetings.organised`, `files.touched`,
`files.created`, `files.byType`, `files.byLocation`, `files.topSites`, `files.madeWithAi`, `cowork.tasks`,
`tasks.completed`, `collaborators.total`, `collaborators.new`, `activity.byMonth`, `activity.byWeekday`.

## File families

`files.byType` groups files by extension. The mapping lives in one place, `FILE_FAMILIES` /
`fileFamilyOf()` in `@workwrapped/schema` (`packages/schema/src/files.ts`), and analytics, the story planner
and the presentation engine all read it from there. Extensions are matched case-insensitively.

| family | extensions |
|---|---|
| `word` (Word) | doc, docx, docm, dot, dotx, dotm, rtf |
| `excel` (Excel) | xls, xlsx, xlsm, xlsb, xlt, xltx, xltm, csv |
| `powerpoint` (PowerPoint) | ppt, pptx, pptm, pps, ppsx, ppsm, pot, potx, potm |
| `pdf` (PDF) | pdf |
| `onenote` (OneNote) | one, onepkg, onetoc2 |
| `loop` (Loop) | loop, fluid |
| `visio` (Visio) | vsd, vsdx, vsdm, vss, vssx, vst, vstx |
| `image` (Images) | png, jpg, jpeg, gif, bmp, tif, tiff, heic, heif, webp, svg |
| `video` (Video) | mp4, mov, m4v, avi, wmv, mkv, webm |
| `other` | anything else, and names without an extension (md, txt, code, …) |

## Known limitations

- **New collaborators** depend on retention: someone you worked with before your retained data begins,
  but not in its first 30 days, can appear as new. People only ever Cc'd or seen in large meetings during
  the baseline still count as "seen".
- **Files** come from search and expose only the last modifier, so file counts are lower bounds. Search
  can miss a few; the story says so in a footnote instead of marking every number.
- **Copilot Chat and Cowork files** are recognised only by where those tools save files ("Microsoft
  Copilot Chat Files" in the OneDrive root; `Documents/Cowork/Tasks/<task>`). A file moved out of those
  folders is no longer recognised, and a file someone put there by hand is counted.
- **Received mail** covers the folders acquisition read (Inbox and subfolders in the demo); deleted items
  are excluded.
- **Meeting hours** attribute an interval to the month in which it starts.
