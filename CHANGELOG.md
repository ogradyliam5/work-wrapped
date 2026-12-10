# Changelog

All notable changes to WorkWrapped are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.2] - 2026-12-10

### Fixed

- **Prevent Free (F1) App Service crash-loop after portal deploy:** When deployed via the Azure
  portal button (`infra/portal.json`), `WW_ENTRA_CLIENT_ID` is not set yet until the admin runs
  `nextStepCommand` in Cloud Shell. Previously the server exited with code 1 on startup, causing
  App Service Free (F1) to crash-loop until it exhausted its 60 daily CPU minutes (`QuotaExceeded` /
  HTTP 403). The server now starts in a fail-closed setup-pending mode that keeps `/healthz` healthy
  (`setupPending: true`), returns HTTP 503 on `/mcp`, `/api/*`, `/config.json` and `/teams-app.zip`,
  and renders a clear "One step left" page at `/` pointing the admin to `nextStepCommand`.
- `deploy/deploy.ps1` now waits for `/healthz` without `setupPending: true` before checking
  `/config.json`, so finishing setup waits cleanly for the restarted production container.

## [1.0.1] - 2026-12-09

### Changed

- **Fixed the Deploy to Azure portal button** by splitting out a pure-ARM portal template
  (`infra/portal.bicep` / `infra/portal.json`) with zero Microsoft Graph Bicep extension resources.
  Azure portal custom deployments refuse `Microsoft.Graph/*` calls (`Authorization_RequestDenied`
  even for a Global Administrator), whereas Azure CLI / Cloud Shell with the same account succeeds.
  The portal button now deploys the App Service and managed identity cleanly and outputs a one-line
  `nextStepCommand` to paste into the Azure portal's Cloud Shell (`>_`) to create the Entra app
  registration and print `adminConsentUrl`. Portal **Redeploy** merges app settings without
  overwriting the configured Entra client id or audiences.
- Added `deploy/install.ps1`: a single-line PowerShell installer for Azure Cloud Shell that also
  works standalone (asking headcount and Copilot add-on, recommending Free / Team / Organisation
  with cost estimates, falling back on 0 Free F1 quota by offering another region or Team, and
  delegating to `deploy/deploy.ps1` with carry-over on redeploy).
- Ordered `id-<name>` (`Microsoft.ManagedIdentity/userAssignedIdentities`) after `asp-<name>` in
  `infra/main.bicep` and `infra/portal.bicep` so a Free (F1) quota error doesn't leave the managed
  identity stranded in the first region when retrying in another region.
- Updated `pnpm release:prepare` and `.github/workflows/release.yml` to build, verify, pin and
  attest both `infra/main.json` and `infra/portal.json`, the Deploy to Azure button, the Cloud Shell
  command and `deploy/install.ps1`.

## [1.0.0] - 2026-12-08

The first public version of WorkWrapped: a Microsoft 365 year in review for employees, built from
deterministic analytics over each user's own Microsoft Graph data.

### Added

#### Analytics and data

- Deterministic analytics engine (`@workwrapped/analytics`). It turns a year of Microsoft 365
  metadata into a schema-valid report with no LLM calls, embeddings, network or paid services, and gives
  the same output for the same input. It covers metrics with plain-language definitions and honest
  completeness (complete, lower bound, partial, or omitted when a source is unavailable), a
  collaboration graph, project clustering (TF-IDF and agglomerative), assertion-aware milestone and
  event detection backed by evidence, diversity-aware ranking of moments, and themes. One shared set of
  participant rules keeps bots, meeting notetakers, role mailboxes, lists, organisations, test accounts
  and the person's own other accounts out of the people scenes.
- Microsoft Graph acquisition (`@workwrapped/graph`). It reads the signed-in user's own sent and
  received mail, calendar, Teams chats, selected Teams channels, files (through the Search API, reported
  as lower bounds), Planner and To Do. It uses delegated permissions only, Graph v1.0 and metadata
  first, with paging, `$batch`, `Retry-After` handling, checkpoints and per-source coverage. There are
  no fixed caps: mail is read month by month, several months at once within Outlook's limit of four
  requests per mailbox, with a 30-minute reading ceiling for extreme cases.
- One pipeline (`@workwrapped/pipeline`) from sign-in to story, run in a Web Worker in the browser and
  by the Copilot add-on on the server, with named custom periods (any dates up to two years).
- A OneDrive ledger store, so the report can be kept in the user's own OneDrive (`/WorkWrapped`) as
  well as in the browser.
- Versioned contracts (`@workwrapped/schema`) for records, the report ledger, slides, intelligence
  patches and share bundles, with DST-safe time utilities and stable ids. JSON Schemas are exported to
  `agents/schemas`.
- A deterministic synthetic year (`@workwrapped/demo-data`) with planted ground truth, traps and
  research scenarios. The analytics engine reaches precision and recall of 1.0 on it.

#### Story and presentation

- Deterministic story planner (`@workwrapped/story`): up to 15 of 24 scenes, omission rules so sparse
  years get shorter stories rather than padded ones, copy that speaks the story's own period, seeded
  copy variants, palettes, a work-style archetype, looking-ahead suggestions and share options. "At
  least" appears only for real gaps.
- The presentation engine (`@workwrapped/wrapped-ui`): an animated `WrappedPlayer` shared by the web
  app, the Teams tab, the MCP App and the portable export. On a desktop the card uses the window's
  height, "How we counted" and the evidence open in a panel beside it, and the backdrop follows each
  scene's palette.
- Share bundles and a portable, self-contained offline HTML export (`@workwrapped/export`). Exports hold
  only the slides the user picks, with evidence, excerpts, links and email addresses removed.

#### Copilot's wording

- Intelligence patch validation and application (`@workwrapped/providers`). Copilot can only propose
  validated changes to narrative text, project names and event wording; it can never change metrics or
  add a highlight.

#### Apps

- Standalone web app (`apps/web`): demo mode with a sample year that needs no tenant, Microsoft sign-in
  with MSAL (Nested App Authentication inside Teams and other Microsoft 365 hosts), generation and
  analysis in the browser, local storage in IndexedDB with an optional OneDrive copy, review, export
  and delete. It ships with a strict Content Security Policy and security headers.
- The Copilot add-on (`apps/mcp-server`): an MCP server over Streamable HTTP whose tools cover status,
  the report, scenes, projects, evidence, coverage, preferences, review, rewording, export links,
  deletion and building a story on the server (`start_generation`, `get_generation_status`,
  `cancel_generation`), in memory, on the person's behalf, saved to their OneDrive. It also serves an
  MCP App that plays the story inside Microsoft 365 Copilot. It requires Microsoft Entra ID bearer
  tokens, exchanges them on-behalf-of with a managed identity (no client secret), isolates users and
  signs short-lived export links. On the Organisation tier build progress (no content) is kept in Table
  storage so any instance can answer.
- Command-line tool (`apps/cli`) for the demo, generation, applying patches, export and benchmarks.

#### Microsoft 365

- A Teams app ("My Wrapped" personal tab), built by the server as `/teams-app.zip` from its settings,
  with the declarative agent for Microsoft 365 Copilot once the add-on's single sign-on step is done.

#### Deployment

- One App Service per organisation serves the web app (with the security headers and CSP Static Web
  Apps had), `/config.json` and `/teams-app.zip` built from its settings, and the optional Copilot
  add-on. It runs from the release package (`workwrapped-app.zip`).
- A Deploy to Azure button with a step-by-step portal wizard that recommends a tier from headcount
  (Free by default, Team, Organisation) and shows its monthly cost. The Bicep template creates the app
  registration with the Microsoft Graph extension (no client secret: the server uses a managed
  identity), merges app settings on redeploy, and never grants consent. `deploy/deploy.ps1` deploys the
  same template from Cloud Shell. The Static Web App, the client secret and the app registration script
  are gone.

#### Quality and project

- Unit and integration tests across every package and app, and Playwright journeys on desktop and
  mobile viewports: the sample-year journey, a hero check, and the Microsoft sign-in journey with
  Entra ID and Graph stubbed.
- Documentation for the architecture, metrics, analytics, story, Graph acquisition, providers, MCP
  Apps, the capability matrix, costs, status, deployment and rollout, and a README with an animated
  capture of the sample year.
- Open-source project files: MIT licence, contributing guide, code of conduct, security policy, support
  guide, issue and pull request templates, CI and CodeQL workflows, and Dependabot.

### Known limitations

- Copy is English only; numbers are localised.
- Admin consent is needed in practice: Microsoft's default consent policy doesn't let people approve
  mail, calendar, chat or file access themselves.
- Not yet verified in a real tenant: a portal deployment creating the app registration, and App
  Service running the package through GitHub's redirect (the Cloud Shell script is the fallback), and
  the Copilot add-on in a live Copilot tenant. See `docs/status.md`.
- The server has no rate limiting yet.

[Unreleased]: https://github.com/ogradyliam5/work-wrapped/compare/v1.0.2...HEAD
[1.0.2]: https://github.com/ogradyliam5/work-wrapped/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/ogradyliam5/work-wrapped/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/ogradyliam5/work-wrapped/releases/tag/v1.0.0
