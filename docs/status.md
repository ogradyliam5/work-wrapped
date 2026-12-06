# Project status

Last reviewed: December 2026. This page is the honest state of each part of WorkWrapped: what is
built, what has been verified and how, and what depends on your tenant, your licences or Microsoft
platform limits. For setting it up, see [deployment.md](deployment.md).

## Versions

| Version | What it is | State | Needs |
|---|---|---|---|
| **Analytics** (no AI) | Deterministic metrics, projects, milestones and the story, computed in the employee's browser | Ready | Free Azure tiers; user-consentable Graph permissions |
| **Standard** | Analytics plus licence-included Microsoft 365 Copilot to sharpen project names and highlights (numbers never change) | Built; the Copilot Chat API is in preview (`/beta`) | Microsoft 365 Copilot licences; admin consent for the Chat API scopes |
| **Premium: Cowork** | The `workwrapped-research` Cowork skill researches weak-evidence highlights and returns a validated patch | Built and tested with a simulated provider | Cowork and a Copilot Credits spending policy |
| **Premium: Copilot harness** | The "WorkWrapped Premium" agent does the same research inside Microsoft 365 Copilot | Built and tested with a simulated provider | Copilot Credits (the harness bills from build and preview time) |

Premium research is never triggered automatically, and only one premium provider runs per report.

## Verified

| Area | How |
|---|---|
| Schema contracts, DST-safe date handling | Unit tests (`packages/schema`) |
| Synthetic year with ground truth (achievements, decoys, research cases) | Unit tests (`packages/demo-data`) |
| Analytics: metrics, collaboration graph, TF-IDF projects, assertion-aware events, diversity ranking | Unit and integration tests; recall 1.0 and precision 1.0 on the sample year |
| Story planner: scene selection, omission rules, lower-bound wording | Unit tests (`packages/story`) |
| Graph acquisition: paging, `$batch`, `Retry-After`, checkpoints, coverage, Copilot Chat and Cowork folders | Unit tests against a fake Graph, plus a timed run on a real tenant (178 documents including 107 Copilot and Cowork outputs read in about 7 seconds) |
| Patch validation and providers (Copilot Chat and Retrieval adapters, Cowork and harness hand-offs) | Unit tests (`packages/providers`) |
| MCP server: 14 tools, Entra JWT validation, on-behalf-of token exchange, per-user isolation, export links, MCP App UI | Unit tests and protocol tests over HTTP; deployed to Azure App Service and checked for 401 + RFC 9728 metadata |
| Web app journeys | Playwright on desktop and mobile: the sample year end to end; Microsoft sign-in (same-tab redirect, and the popup used inside Teams frames) with Entra ID and Graph stubbed; failed-run retry; per-tenant `config.json` |
| Real tenant | Signed in and generated a Wrapped against a real Microsoft 365 tenant (mail, calendar, Teams chats, files, Planner, To Do) |

Run everything locally with `pnpm test`, `pnpm typecheck` and `pnpm e2e`.

## Depends on your tenant

- **Admin consent.** Teams channel messages, meeting transcripts, the People API and the Copilot Chat API use admin-only Graph permissions. Without consent, the Analytics version works with user-consentable permissions only. The deployment script prints the consent link.
- **Copilot Studio connection.** Connecting the WorkWrapped agent to the MCP server uses an OAuth connection that an admin finishes interactively in Copilot Studio.
- **Teams and Microsoft 365 Copilot availability.** Making the app and agent available to staff goes through the Teams admin center (upload and setup policy).
- **Copilot Business.** Whether Copilot Business counts as a Microsoft 365 Copilot licence for zero-rated agent use hasn't been confirmed. Test with one licensed user before rollout.

## Platform limits worth knowing

- Proactive Teams messages work only from the standard Copilot Studio harness. MCP Apps render in Microsoft 365 Copilot and the preview chat, not in Teams chat. The two harnesses can't call each other, so the standard agent is the front door and the in-Copilot player is reached through the declarative agent.
- The Work IQ API is credit-metered even for licensed users, so it is never used in the licence-only path.
- `/me/drive/recent` is documented as returning no data after November 2026, so files come from Microsoft Search plus the Copilot Chat and Cowork folders.
- File counts are lower bounds: search is relevance- and security-trimmed, and only the most recent editor of a file is visible.

## Known gaps and next steps

- Copy is English only (numbers and dates are localised).
- The MCP server's on-behalf-of exchange uses a client secret; federated credentials with a managed identity are the next hardening step.
- No rate limiting on the MCP server beyond App Service quotas.
- Copilot Pages (stored in SharePoint Embedded containers) are not read.
- Two Copilot Studio topics (delete my data, invitation preferences) are held back until their Power Automate flows are imported.
