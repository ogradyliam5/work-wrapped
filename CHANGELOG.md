# Changelog

All notable changes to WorkWrapped are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

The first public version of WorkWrapped: a Microsoft 365 year in review for employees, built from
deterministic analytics over each user's own Microsoft Graph data.

### Added

#### Analytics and data

- Deterministic analytics engine (Version 0, `@workwrapped/analytics`). It turns a year of Microsoft 365
  metadata into a schema-valid report with no LLM calls, embeddings, network or paid services, and gives
  the same output for the same input. It covers metrics with plain-language definitions and honest
  completeness (complete, lower bound, partial, or omitted when a source is unavailable), a
  collaboration graph, project clustering (TF-IDF and agglomerative), assertion-aware milestone and
  event detection backed by evidence, diversity-aware ranking of moments, and themes.
- Microsoft Graph acquisition (`@workwrapped/graph`). It reads the signed-in user's own sent and
  received mail, calendar, Teams chats, selected Teams channels, files (through the Search API, reported
  as lower bounds), Planner and To Do. It uses delegated permissions only, Graph v1.0 and metadata
  first, with paging, `$batch`, `Retry-After` handling, checkpoints and resume, and per-source coverage.
- A OneDrive ledger store, so the report can be kept in the user's own OneDrive (`/WorkWrapped`) as
  well as in the browser.
- Versioned contracts (`@workwrapped/schema`) for records, the report ledger, slides, intelligence
  patches and share bundles, with DST-safe time utilities and stable ids. JSON Schemas are exported to
  `agents/schemas`.
- A deterministic synthetic year (`@workwrapped/demo-data`) with planted ground truth, traps and
  research scenarios. The analytics engine reaches precision and recall of 1.0 on it.

#### Story and presentation

- Deterministic story planner (`@workwrapped/story`) with 23 scenes, omission rules so sparse years get
  shorter stories rather than padded ones, seeded copy variants, palettes, a work-style archetype,
  looking-ahead suggestions and share options.
- The presentation engine (`@workwrapped/wrapped-ui`): an animated `WrappedPlayer` with 23 scenes,
  shared by the web app, the MCP App and the portable export.
- Share bundles and a portable, self-contained offline HTML export (`@workwrapped/export`). Exports hold
  only the slides the user picks, with evidence, excerpts, links and email addresses removed.

#### Optional AI providers

- Intelligence patch validation and application (`@workwrapped/providers`). AI providers can only
  propose validated changes to events, project names and narrative text; they can never change metrics.
- A provider registry with budgets and a single-premium-provider rule. The licence-only runtime never
  invokes premium providers, and nothing premium is triggered automatically.
- Microsoft 365 Copilot Chat API and Retrieval API adapters for the licence-included Standard mode.
- Premium research handoffs to a Cowork skill and a Copilot Studio harness agent, bounded to 8
  candidates in 4 topics, plus a simulated provider for tests and demos.

#### Apps

- Standalone web app (`apps/web`): demo mode with a sample year that needs no tenant, Microsoft sign-in
  with MSAL (Nested App Authentication inside Teams and other Microsoft 365 hosts), generation and
  analysis in the browser, local storage in IndexedDB with an optional OneDrive copy, review, export
  and delete. It ships with a strict Content Security Policy and security headers.
- MCP server (`apps/mcp-server`) over Streamable HTTP with 14 tools: status, report, scenes, projects,
  evidence, coverage, preferences, review, export links, deletion, premium research and generation. It
  also serves an MCP App UI resource that plays the Wrapped inside Microsoft 365 Copilot. In production
  it requires Microsoft Entra ID bearer tokens, reads the ledger with an on-behalf-of token, isolates
  users, signs short-lived export links, and returns Adaptive Card summaries.
- Command-line tool (`apps/cli`) for the demo, generation, applying patches, export and benchmarks.

#### Microsoft 365 agents

- A WorkWrapped Copilot Studio agent (standard harness) with custom topics, and a WorkWrapped Premium
  agent for bounded research.
- A `workwrapped-research` Cowork skill.
- A declarative agent package for opening the Wrapped as an MCP App in Microsoft 365 Copilot.
- Teams Adaptive Cards (invitation, progress, completion, highlights and premium offer), Power
  Automate flows for invitations and notifications, and SharePoint list definitions for campaigns.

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
  Apps, the host capability matrix, costs and deployment.
- Open-source project files: MIT licence, contributing guide, code of conduct, security policy, support
  guide, issue and pull request templates, CI and CodeQL workflows, and Dependabot.

### Known limitations

- Copy is English only; numbers are localised.
- The Microsoft 365 Copilot Chat API is in preview (`/beta`).
- Teams channel messages, transcripts and the Copilot Chat API need admin consent. Without it, the
  analytics-only version still works with user-consentable permissions.
- The premium providers are built and tested with mocks but have not been run against a live tenant.
- The MCP server has no rate limiting yet.

[Unreleased]: https://github.com/ogradyliam5/workwrapped/commits/main
