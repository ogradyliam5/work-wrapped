# Microsoft Graph acquisition (`@workwrapped/graph`)

WorkWrapped reads **only the signed-in user's own data**, with **delegated** permissions, **metadata first**. There are no tenant-wide exports and no application permissions. Graph **v1.0** is used everywhere. Beta is used only when `useBeta: true` is passed. Every endpoint, query option, limit and permission below was checked against Microsoft Learn in December 2026. Items Learn does not confirm are marked **UNVERIFIED**.

## Public API

```ts
acquireDataset({ tokenProvider, user?, period, preferences, signal?, onProgress?, checkpoints?, fetchImpl?, limits?, useBeta?, channels?, resumeFrom? })
  -> Promise<{ dataset: Dataset; checkpoints: SourceCheckpoint[] }>   // throws AcquisitionAbortedError { partial } on cancel
scopesFor(preferences, { includeStore? }) / scopesForSource(source, preferences) / GRAPH_SCOPES
resolveUser(tokenProvider, { fetchImpl? })          // GET /me + /me/mailboxSettings, Windows tz -> IANA
new GraphClient({ tokenProvider, fetchImpl?, useBeta?, signal? })   // paging, $batch, retries
new OneDriveLedgerStore({ tokenProvider, fetchImpl? }).save/load/list/delete
```

`TokenProvider.getToken(scopes)` is supplied by the host: MSAL-browser `acquireTokenSilent`, or MSAL-node on-behalf-of. Scopes are Graph short names. If a token cannot be acquired (for example, consent is missing), only that source is marked `denied`.

## Source table

| Source | Endpoint (v1.0) | Least-privilege delegated permission | Limits / query options used | Exhaustive? | Learn |
|---|---|---|---|---|---|
| Profile | `GET /me?$select=…` | User.Read | – | – | [user-get](https://learn.microsoft.com/graph/api/user-get?view=graph-rest-1.0) |
| Time zone, locale | `GET /me/mailboxSettings` | MailboxSettings.Read | `timeZone` is a Windows name by default, or IANA if the admin configured it. Both are mapped to IANA. | – | [user-get-mailboxsettings](https://learn.microsoft.com/graph/api/user-get-mailboxsettings?view=graph-rest-1.0) |
| Sent mail | `GET /me/mailFolders/sentitems/messages?$filter=sentDateTime ge … and sentDateTime lt …&$select=…&$top=1000` | **Mail.ReadBasic** (metadata-only). **Mail.Read** only when `contentAccess = metadata-and-snippets`, which adds `bodyPreview`. | `$top` 1–1000; follow the whole `@odata.nextLink`. Never manipulate `$skip`. | yes | [user-list-messages](https://learn.microsoft.com/graph/api/user-list-messages?view=graph-rest-1.0), [permissions: Mail.ReadBasic excludes body/previewBody](https://learn.microsoft.com/graph/permissions-reference) |
| Received mail | `GET /me/messages?$filter=receivedDateTime ge … and receivedDateTime lt … and isDraft eq false`. Then exclude, client-side, `parentFolderId` ∈ {sentitems, drafts, outbox, junkemail} (folder ids come from one `$batch` of `GET /me/mailFolders/{wellKnownName}`) and anything sent by me. | Mail.ReadBasic / Mail.Read | as above | yes | [mailFolder well-known names](https://learn.microsoft.com/graph/api/resources/mailfolder?view=graph-rest-1.0) |
| Calendar | `GET /me/calendarView?startDateTime=…&endDateTime=…&$select=…&$top=1000` with `Prefer: outlook.timezone="UTC"` | **Calendars.ReadBasic** (metadata-only). Calendars.Read when snippets are on (`bodyPreview`). | Recurrences are expanded. Bounds carry explicit UTC instants from `zonedStartOfDay` / `zonedEndExclusive`, so DST is handled. `$top` max 1000. | yes | [calendar-list-calendarview](https://learn.microsoft.com/graph/api/calendar-list-calendarview?view=graph-rest-1.0) |
| Teams chats (list) | `GET /me/chats?$expand=lastMessagePreview&$orderby=lastMessagePreview/createdDateTime desc&$top=50` | **Chat.Read** (Chat.ReadBasic suffices to list, but messages need Chat.Read) | `$top` max 50. Listing stops at the first chat whose last message predates the period, bounded only by the reading ceiling (or `maxChats` when set). | bounded | [chat-list](https://learn.microsoft.com/graph/api/chat-list?view=graph-rest-1.0) |
| Chat members | `$batch` of `GET /chats/{id}/members` | Chat.ReadBasic (covered by Chat.Read) | `$expand=members` caps at 25 members, so the members endpoint is used instead | – | [chat-list-members](https://learn.microsoft.com/graph/api/chat-list-members?view=graph-rest-1.0) |
| Chat messages | `$batch` (≤ 20 per batch) of `GET /chats/{id}/messages?$top=50&$orderby=createdDateTime desc&$filter=createdDateTime lt {end}` | Chat.Read | `$top` max 50. Only descending order. `createdDateTime` supports `lt` only, and `$filter` needs `$orderby` on the same property. Paging continues backwards until a message predates the start, bounded only by the reading ceiling (or `maxMessagesPerChat` when set). `systemEventMessage` items are skipped; HTML is stripped to text. | bounded | [chat-list-messages](https://learn.microsoft.com/graph/api/chat-list-messages?view=graph-rest-1.0) |
| Teams channels | `GET /teams/{team}/channels/{channel}/messages?$top=50&$expand=replies`, **only for channels the user selected** (`channels` option) | **ChannelMessage.Read.All (admin consent)**. A 403 becomes coverage `denied` and the run continues. | `$top` max 50, up to 200 replies per expansion. No `$filter`/`$orderby`, so the date filter is applied client-side, bounded only by the reading ceiling (or `maxMessagesPerChannel` when set). | bounded | [channel-list-messages](https://learn.microsoft.com/graph/api/channel-list-messages?view=graph-rest-1.0) |
| Files | 1. `POST /search/query` `{ entityTypes:["driveItem"], query:{ queryString:"LastModifiedTime>{start-1d} AND LastModifiedTime<{end+1d} AND (filetype:docx OR … OR filetype:pdf) AND (Author:\"{name}\" OR ModifiedBy:\"{name}\")" }, from, size:500, sortProperties:[{name:"lastModifiedDateTime",isDescending:true}] }`. 2. `GET /me/drive/root:/Microsoft Copilot Chat Files:/children`. 3. `GET /me/drive/root:/Documents/Cowork/Tasks:/children`, then `$batch` of `/me/drive/items/{task}/children` and each task's `output` folder. | **Files.Read.All**. The search entity table lists Files.Read.All or Sites.Read.All for driveItem. The query page's own table conflicts with this (it lists Mail.Read); see Known gaps. | Search is narrowed server-side to document types (Word, Excel, PowerPoint, PDF, OneNote, Loop, Visio, Power BI) and to the person as author or last editor; the author clause is only a hint, every hit is still checked against `createdBy`/`lastModifiedBy`, and if it returns nothing the search is repeated without it. Further pages are fetched in parallel (`concurrency`) up to `maxFiles`. Markdown, code and images are not searched: synced code folders (`node_modules` and the like) hold tens of thousands of them. Copilot Chat and Cowork deliverables, including Markdown, are read directly from their folders, tagged `madeWith` and (for Cowork) `coworkTask`, a readable version of the task folder name. Files under dependency folders (`node_modules`, `.git`, `.venv`, …) are dropped. The whole OneDrive is never walked (one real OneDrive held 27,600 synced files; `delta` took 33 s). | **no**: lower bound; search results `fromSearch: true`, folder reads `fromSearch: false` | [search-api-overview](https://learn.microsoft.com/graph/api/resources/search-api-overview?view=graph-rest-1.0), [search-concept-files](https://learn.microsoft.com/graph/search-concept-files), [driveitem-list-children](https://learn.microsoft.com/graph/api/driveitem-list-children?view=graph-rest-1.0) |
| Planner | `GET /me/planner/tasks`, plus a `$batch` of `GET /planner/plans/{id}` for plan titles | Tasks.Read | Follows `@odata.nextLink`. Learn documents no `$top` (**UNVERIFIED**). | yes | [planneruser-list-tasks](https://learn.microsoft.com/graph/api/planneruser-list-tasks?view=graph-rest-1.0) |
| To Do | `GET /me/todo/lists`, then a `$batch` of `GET /me/todo/lists/{id}/tasks` | Tasks.Read | `$filter`/`$top` support on tasks is **UNVERIFIED**, so tasks are paged and filtered client-side (created, completed or due in the period). | yes | [todotasklist-list-tasks](https://learn.microsoft.com/graph/api/todotasklist-list-tasks?view=graph-rest-1.0) |
| Ledger store | `GET/PUT/DELETE /me/drive/root:/WorkWrapped/{reportId}.json` and `…/index.json` | **Files.ReadWrite** (Files.ReadWrite.AppFolder covers only `/special/approot`) | Simple upload is limited to 250 MB. Download goes through `@microsoft.graph.downloadUrl` with no bearer token. DELETE moves the item to the recycle bin. | – | [driveitem-put-content](https://learn.microsoft.com/graph/api/driveitem-put-content?view=graph-rest-1.0), [driveitem-get-content](https://learn.microsoft.com/graph/api/driveitem-get-content?view=graph-rest-1.0), [driveitem-delete](https://learn.microsoft.com/graph/api/driveitem-delete?view=graph-rest-1.0) |
| Transcripts | not acquired | – | – | – | – |

**APIs deliberately avoided:**
- Metered or protected export APIs: `/chats/getAllMessages`, `/users/{id}/chats/getAllMessages`, `/teams/{id}/channels/getAllMessages` (application-only, [channel-getallmessages](https://learn.microsoft.com/graph/api/channel-getallmessages?view=graph-rest-1.0)).
- Application permissions of any kind.
- `/me/drive/recent`: Learn says it is degraded until November 2026 and stops returning data after that ([drive-recent](https://learn.microsoft.com/graph/api/drive-recent?view=graph-rest-1.0)).

## Engine behaviour

- **Paging:** follows `@odata.nextLink` for list APIs and uses `from`/`size` for search.
- **`$batch`:** at most 20 requests per batch; relative URLs without a version prefix. The outer batch returns 200 even when inner requests are throttled, so each inner 429/503/504 is retried using its own `Retry-After` ([json-batching](https://learn.microsoft.com/graph/json-batching), [throttling](https://learn.microsoft.com/graph/throttling)).
- **Retries:** 429, 503 and 504 honour `Retry-After`, given in seconds or as an HTTP date. Without it, capped exponential backoff with jitter is used. Default: 5 retries.
- **Concurrency:** sources run with bounded concurrency (default 4).
- **Mail, month by month.**
  - Sent and received mail are read in monthly slices, with month boundaries in the person's time zone and clamped to the period.
  - Up to 4 slices are read at once, and each pages through its own `$filter`.
  - A record is kept only when it falls inside its slice.
  - The checkpoint is `{ "v": 1, "slices": { "<slice start>": "<next page>" | "done" } }`, so a cancelled run resumes without re-reading finished months.
- **Sizing:**
  - On a fresh run, each mail slice is counted first, with `GET {collection}/$count?$filter=…` and `ConsistencyLevel: eventual`.
  - When every slice answers, progress reads "12,000 of about 150,000". Received mail is approximate, because some folders and your own mail are excluded afterwards.
  - Counting is optional: any error means progress just counts up. Counts are never used as headline numbers. **UNVERIFIED** on a real tenant: whether Outlook answers `$count` with this filter.
- **Mailbox lane:** across every source, at most 4 requests to the mailbox (`/me/messages`, `/me/mailFolders`, `/me/calendarView`, `/me/events`, `/me/calendar`, `/me/mailboxSettings`) are in flight at once, as Outlook allows. A slot is released before any retry wait.
- **No fixed caps; a reading ceiling instead.**
  - Mail, calendar, chats, channels and tasks have no count caps by default (`Infinity`), so a heavy mailbox is read in full.
  - One ceiling bounds the whole run: `maxDurationMs`, 30 minutes by default. A source still paging when it passes stops, notes "Stopped after 30 minutes of reading…", and is marked `partial`, so its numbers read "at least".
  - Files keep `maxFiles` (5,000) because search results are a lower bound anyway.
- **Large arrays:** records are appended with a loop (`appendAll`), never `push(...array)`, which overflows the call stack from about 125,000 items.
- **Cancellation:** `AbortSignal` cancels the run, which rejects with `AcquisitionAbortedError`.
- **Token safety:** bearer tokens are only ever sent to `https://graph.microsoft.com`, and absolute `nextLink`s are checked against that origin.
- **Checkpoints:**
  - Each source updates its `SourceCheckpoint` after every page, then emits that page's records, so `{ checkpoints, resumeFrom: partial.dataset }` resumes without gaps or duplicates.
  - `cursor` holds the `nextLink`. For multi-cursor sources (chats, channels, files, To Do) it holds a small JSON state.
  - Planner is checkpointed only when it completes.
- **De-duplication:** by record `id`, per kind.
- **Coverage:** each source gets one of these statuses:
  - `complete`
  - `partial`: a cap or the reading ceiling stopped an enumerated source, a sub-request failed, or the run was resumed without the earlier records. (A search source hitting its cap stays `complete` with a note: it was never exhaustive.)
  - `denied`: HTTP 403/401, or the token was refused.
  - `unavailable`: HTTP 404, or no mailbox.
  - `not-requested`
  - `error`

  Each entry also lists the permissions it relied on and whether retrieval was exhaustive.
- **Retention gaps:** mail, calendar and Teams get `retentionGapDetected: true` plus a note when their earliest record is more than `retentionGapDays` (default 30) after the period start and no cap was hit.
- **Person.kind heuristics:**
  - `bot`: noreply / no-reply / donotreply / notifications / mailer-daemon / postmaster / bounces / alerts; Microsoft service senders; Teams `from.application`.
  - `service`: svc- / service / admin / helpdesk / jira…; calendar resources.
  - `group`: all / everyone / staff / team / dl- / -dl / list…
  - Everything else is `person`, or `unknown` when there is neither a name nor an address.

## Received-mail decision

Two options were considered: `/mailFolders/inbox/messages`, or `/me/messages` with exclusions. Inbox-only silently drops mail that rules, Focused/Other, archiving or manual filing moved to another folder. `/me/messages` covers every folder, including Deleted Items and Clutter (documented), so it is used. Sent Items, Drafts, Outbox and Junk are removed by folder id, and self-sent mail is removed by sender.

The coverage note records the remaining caveats:
- Deleted Items **are** counted.
- The Online Archive mailbox is **not**.
- `$filter` on `parentFolderId` is UNVERIFIED, so the exclusion is applied client-side.

## Known gaps

- **Files are a lower bound.** Search is relevance-trimmed and security-trimmed, and `lastModifiedBy` reflects only the most recent editor.
- **Search permission conflict.** For the search query API, Learn's query page and its entity-type table disagree on the least-privileged permission. Files.Read.All is requested.
- **KQL date syntax.** `LastModifiedTime>date` is the documented form. `>=` is not documented, so the window is widened by one day and trimmed client-side.
- **Channel ordering is undocumented.** Pages are read up to the cap.
- **Large reply threads.** Threads with more than 200 replies lose the extra replies; a note is recorded.
- **Channel selection is not in the contract.** `UserPreferences` has no field for selected channels, so they are passed via the `channels` option.
- **Exclusions are not applied here.** `excludedPeople` and `excludedKeywords` are left to analytics; acquisition does not apply them.
