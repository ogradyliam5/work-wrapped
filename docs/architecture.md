# WorkWrapped architecture

> Your work. Your impact. Your year.

WorkWrapped is deterministic first. One pipeline reads a person's own Microsoft 365 metadata, analyses
it into a structured report (`WrappedReport`, the ledger) and plans a story from it. Copilot may only
*propose* wording, as an `IntelligencePatch` that is validated against the report before it's applied.
The same player renders the story everywhere: the web app, the Teams tab, Microsoft 365 Copilot and
the portable HTML export.

```
                 ┌──────────────── the person's browser or Teams tab (their own sign-in) ────────────────┐
 Microsoft 365   │  apps/web ──► Web Worker running @workwrapped/pipeline                                 │
 (Graph v1.0) ──►│                 @workwrapped/graph ──► Dataset ──► @workwrapped/analytics ──► report   │
  mail, calendar │                 paging, $batch,        (transient,   metrics · collaborators ·         │
  chats, files,  │                 Retry-After, monthly   compact,      projects · events · themes       │
  tasks          │                 mail slices, coverage  discarded)          │                           │
                 │                                                     @workwrapped/story (planSlides)   │
                 │  @workwrapped/wrapped-ui (WrappedPlayer) ◄── slides ◄── report ──► IndexedDB (private)  │
                 │                                                            └──► their OneDrive         │
                 └────────────────────────────────────────────────────────────────────────────────────────┘
                                               ▲ serves the app, /config.json, /teams-app.zip
 ┌─────────────────────────── one Azure App Service per organisation (apps/mcp-server) ────────────────────┐
 │ the web app (static files with a strict CSP) · /config.json and /teams-app.zip built from app settings  │
 │ Copilot add-on (optional): the MCP server Microsoft 365 Copilot calls as the person                     │
 │   start_generation ──► the same runPipeline, on behalf of the person, in memory ──► their OneDrive      │
 │   open_wrapped / get_wrapped_scene ──► the player as an MCP App inside Copilot                          │
 │   apply_story_patch ──► Copilot's wording, through validatePatch / applyPatch                           │
 │ Organisation tier: build progress (no content) in Table storage, a limit on builds across instances     │
 └──────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## Packages

| Package | Role | Runs in |
|---|---|---|
| `@workwrapped/schema` | Versioned contracts (zod): records, ledger entities, slides, patches, report; the shared participant rules; DST-safe time and stable ids | everywhere |
| `@workwrapped/demo-data` | Deterministic synthetic year with planted ground truth and traps | everywhere |
| `@workwrapped/graph` | Delegated Graph acquisition, checkpoints, coverage; the OneDrive report store | browser, Node |
| `@workwrapped/analytics` | The analytics engine: metrics, collaboration, projects, events, ranking of moments | browser, Node |
| `@workwrapped/story` | Deterministic scene planner, copy that speaks the story's own period, palettes, archetype | browser, Node |
| `@workwrapped/pipeline` | `runPipeline` (resolve user → acquire → analyse → plan) and the period rules, shared by the browser's worker and server builds | browser (Web Worker), Node |
| `@workwrapped/providers` | `validatePatch` and `applyPatch` for Copilot's wording patches | browser, Node |
| `@workwrapped/wrapped-ui` | The presentation engine (`WrappedPlayer`, 24 scene kinds, at most 15 in a story) | browser, Teams tab, MCP App iframe |
| `@workwrapped/export` | Share bundles and portable single-file HTML | browser, Node |
| `apps/web` | The web app: sign-in, setup, the worker, the player, the report hub, sharing | browser |
| `apps/mcp-server` | The one server: serves the web app, `/config.json` and `/teams-app.zip`; with the add-on, the MCP server and the MCP App | Node (App Service) |
| `apps/cli` | Headless demo, generation, patching, export, benchmark | Node |
| `agents/` | The declarative agent for Microsoft 365 Copilot and the JSON Schemas | Microsoft 365 |
| `infra/`, `deploy/` | The Bicep template, the Deploy to Azure form, the Cloud Shell script | Azure |

## Key decisions

1. **Stories are built in the person's browser.** Acquisition and analysis are isomorphic TypeScript in
   one pipeline, run in a Web Worker so the page stays responsive. The browser reads Graph with the
   person's own delegated token, so there is no compute to pay for and nobody else's identity can be
   used to read their data.
2. **The report lives with the person.** IndexedDB on the device, plus an optional copy in their own
   OneDrive (`/WorkWrapped/{reportId}.json`, `Files.ReadWrite`). It is private, deletable and inside the
   tenant boundary. The MCP server reads it on behalf of the caller (on-behalf-of), so the Copilot
   experience needs no database.
3. **Exact numbers win over speed.** There are no fixed caps: a heavy mailbox is read in full, a month
   at a time with several months in parallel, within Outlook's four concurrent requests per mailbox,
   honouring `Retry-After`. Mail is counted up front for honest progress, never as a headline number.
   The only limit is 30 minutes of reading in total; only a source cut short by it, by lost history or
   by a refusal reads "at least". Files are the accepted exception: search can miss a few, and the
   footnote says so. See [graph-acquisition.md](graph-acquisition.md).
4. **Metrics are never AI-generated.** `IntelligencePatch` has no metric operations. Copilot can set
   narrative text, rename projects, reword or reject events, each checked against ids and evidence
   ([providers.md](providers.md)).
5. **Confidence is separate from importance.** High-importance, weak-evidence events are marked as
   unconfirmed in the story rather than asserted.
6. **People are people.** One participant classifier (`packages/schema/src/participants.ts`) keeps bots,
   meeting notetakers, role and shared mailboxes, lists, organisations, test accounts and the person's
   own other accounts out of every people scene ([analytics.md](analytics.md#who-counts-as-a-person)).
7. **Same presentation engine everywhere**: web app, Teams tab, MCP App (Microsoft 365 Copilot),
   portable HTML. Phones get the full-screen card; desktops get the same card at the window's height,
   with "How we counted" and the evidence in a panel beside it.
8. **One App Service per organisation.** It runs straight from the release package and writes
   `/config.json` and `/teams-app.zip` from its own settings, so a deployment needs no file patching. A
   tier sets its size: Free (F1), Team (B1), Organisation (P0v3 with autoscale and Table storage). See
   [deployment.md](deployment.md) and [costs.md](costs.md).
9. **Server builds keep progress, never content or tokens.** The Copilot add-on runs the same
   `runPipeline` under the person's delegated identity (on-behalf-of, the server proving its own
   identity with a managed identity rather than a client secret), marks the story `builtOn: "server"`
   and saves it to their OneDrive. The dataset and the Graph token live in memory for the build only.
   Job state is stage, percentage, per-source counts, report id and fixed error text: `queued →
   connecting → acquiring → analysing → saving → complete`, or `failed`/`cancelled`. On the
   Organisation tier it is kept in Azure Table storage (keyed by a hash of the person's ids) so any
   instance can answer a progress check; if the building instance restarts, the person is asked to
   start again, because keeping tokens at rest would let whoever runs the subscription act as them.

## Data minimisation

- Metadata first. `bodyPreview` (Graph's preview of up to 255 characters) only with the person's
  "metadata and short previews" choice; bodies and attachments are never downloaded.
- The raw `Dataset` is transient, kept compactly in the worker and discarded after analysis; the
  report keeps evidence references (ids, deep links, excerpts of up to 280 characters).
- Share bundles strip evidence, excerpts, links and email addresses.
- Delete removes every version locally and the OneDrive copy (from Copilot: the whole `/WorkWrapped`
  folder, to the recycle bin, and any build in progress).
- Server builds keep only job progress (no content, settings or tokens); see
  [MCP Apps](mcp-apps.md#server-builds-copilot-add-on).

See also: [metrics](metrics.md), [analytics](analytics.md), [story](story.md),
[graph acquisition](graph-acquisition.md), [providers](providers.md), [MCP Apps](mcp-apps.md),
[capability matrix](capability-matrix.md), [costs](costs.md), [deploying to your organisation](deployment.md),
[status](status.md).
