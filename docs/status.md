# Project status

Last reviewed: 8 December 2026, for 1.0. This page is the honest state of each part of WorkWrapped:
what is built, what has been verified and how, what hasn't been tried in a real tenant yet, and what
depends on your tenant, your licences or Microsoft platform limits. For setting it up, see
[deployment.md](deployment.md).

## What there is

| Part | What it is | State | Needs |
|---|---|---|---|
| **The web app** | The story built in each person's browser, in a Web Worker: their own data, read with their own sign-in. Also the Teams tab. | Ready | One App Service (Free is enough to try it); admin consent for the Graph permissions |
| **The Copilot add-on** (optional) | People with Microsoft 365 Copilot build and play their story in Copilot chat. Your App Service builds it on their behalf, in memory, and saves it to their OneDrive. Copilot can reword the story through validated patches. | Built and tested locally; not yet run in a live Copilot tenant | Microsoft 365 Copilot licences; one single sign-on step in the Teams Developer Portal |
| **Deployment** | A Deploy to Azure button with a step-by-step form that sizes a tier from headcount (Free, Team, Organisation), and the same template from Cloud Shell | Built and tested locally; see the unverified items below | Contributor on the subscription; Application Developer to register the app |

## Verified

| Area | How |
|---|---|
| Schema contracts, DST-safe dates, the shared participant rules (bots, notetakers, role mailboxes, lists, organisations, test accounts, the person's own other accounts) | Unit tests (`packages/schema`) |
| Synthetic year with ground truth (achievements, decoys, people traps) | Unit tests (`packages/demo-data`) |
| Analytics: metrics, collaboration graph, TF-IDF projects, assertion-aware events, diversity ranking of moments; sources turned off aren't gaps | Unit and integration tests; recall 1.0 and precision 1.0 on the sample year |
| Story planner: 15 scenes at most, the drop order, period-aware copy (calendar years, the last 12 months, named custom periods), "at least" only for real gaps | Unit tests (`packages/story`) |
| One pipeline for the browser and the server (`packages/pipeline`), with the period rules | Unit tests; the web app's journeys run it in a Web Worker |
| Heavy mailboxes: no fixed caps, a 30-minute reading ceiling, mail read month by month in parallel within Outlook's 4 concurrent requests per mailbox, `$count` for progress, no call-stack overflow on very large sources | Unit tests against a fake Graph (`packages/graph`) |
| Graph acquisition: paging, `$batch`, `Retry-After`, checkpoints, coverage, the Copilot Chat and Cowork file folders | Unit tests against a fake Graph, plus a timed run on a real tenant before 1.0 (178 documents, including 107 Copilot and Cowork outputs, in about 7 seconds) |
| Patch validation and application | Unit tests (`packages/providers`) |
| The server: Entra token validation, on-behalf-of with a managed identity (no client secret), per-user isolation, server builds (`start_generation`, `get_generation_status`, `cancel_generation`), one active build per person, build progress in Table storage across instances, export links, the MCP App, `/config.json` and `/teams-app.zip` | Unit tests and protocol tests over HTTP; the release bundle smoke-tested (it starts and serves `/`, `/config.json` and a Teams package that validates against Microsoft's schema) |
| The template and the form | `az bicep build` with no warnings; the form's tier recommendation evaluated for every headcount from 1 to 100,000; the Cloud Shell script's parameters and steps tested |
| Web app journeys | Playwright on desktop and mobile: the sample year end to end; Microsoft sign-in (same-tab redirect, and the popup used inside Teams frames) with Entra ID and Graph stubbed; failed-run retry; the desktop frame ("How we counted" beside the card, with axe finding no accessibility violations) |
| Real tenant (before 1.0) | Signed in and generated a story against a real Microsoft 365 tenant (mail, calendar, Teams chats, files, Planner, To Do) |

Run everything locally with `pnpm test`, `pnpm typecheck` and `pnpm e2e`.

## Not yet verified in a real tenant

Each has a fallback, described in [deployment.md](deployment.md#not-yet-verified-in-a-real-tenant).

- **UNVERIFIED: a portal deployment creating the app registration.** The Deploy to Azure button
  creates the Entra app registration with the Microsoft Graph Bicep extension. Whether a portal
  deployment can run Graph extension resources hasn't been tried. Fallback: the Cloud Shell script,
  which deploys the same template with your own CLI sign-in.
- **UNVERIFIED: run-from-package through GitHub's redirect.** App Service runs the release package
  from its GitHub release URL (`WEBSITE_RUN_FROM_PACKAGE`), which redirects to a storage host. Fallback:
  download the package and deploy it with `az webapp deploy`.
- **UNVERIFIED: `$count` on Outlook.** Mail is counted up front with `/$count` on each month of the
  message lists (with `ConsistencyLevel: eventual`) to size progress. The fake Graph answers it; a real mailbox hasn't. If
  it isn't supported, progress just counts up; no number depends on it.
- **UNVERIFIED: the Copilot widget origin hash.** Copilot renders MCP Apps on
  `{sha256(host)}.widget-renderer.usercontent.microsoft`. WorkWrapped uses all 64 hex characters of
  the SHA-256; the earlier agent version used 32. Check against Microsoft's generator
  (https://aka.ms/mcpwidgeturlgenerator); `WW_ALLOWED_ORIGINS` overrides it.

## Depends on your tenant

- **Admin consent.** Microsoft's default consent policy doesn't let people approve mail, calendar,
  chat or file access themselves, and Teams channel messages need admin consent in any case. The
  deployment's outputs include the consent link.
- **Teams and Microsoft 365 Copilot availability.** Making the app and the agent available to staff
  goes through the Teams admin center (upload and setup policy) and, for the agent, the Microsoft 365
  admin center.
- **Copilot Business.** Whether Copilot Business counts as a Microsoft 365 Copilot licence for agents
  in Copilot chat hasn't been confirmed. Test with one licensed user before rollout.

## Platform limits worth knowing

- MCP Apps render in Microsoft 365 Copilot (web and desktop); not every Copilot host supports full
  screen. Where they don't render, every tool result still ends with a link into the web app.
- `/me/drive/recent` is documented as returning no data after November 2026, so files come from
  Microsoft Search plus the Copilot Chat and Cowork folders.
- File counts are lower bounds: search is relevance- and security-trimmed, and only the most recent
  editor of a file is visible. The story says so in a footnote rather than marking each number.
- The Free tier (F1) has 60 CPU minutes a day and pauses when they run out; the Copilot add-on builds
  one story at a time there.

## Known gaps and next steps

- Copy is English only (numbers and dates are localised).
- Closing the tab during a long read starts it again next time; checkpoints aren't kept across visits.
- No rate limiting on the server beyond App Service quotas.
- Copilot Pages (stored in SharePoint Embedded containers) are not read.
- `work-wrapped-hosted`, a multi-tenant hosted variant that runs released builds of this repository, is
  planned as a separate repository.
