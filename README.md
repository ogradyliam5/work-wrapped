<div align="center">

<img src="docs/images/landing.png" alt="WorkWrapped landing page: the year 2026 set huge, filled with twelve coloured monthly bands, beside the line 'Your work. Your impact. Your year.'" width="100%">

# WorkWrapped

**Your work. Your impact. Your year.**

An open-source year in review for Microsoft 365. Every employee gets an animated story of their year:
the projects they drove, the milestones they hit and the people they worked with, built from their own
Microsoft 365 activity, in their own browser.

[![CI](https://github.com/ogradyliam5/workwrapped/actions/workflows/ci.yml/badge.svg)](https://github.com/ogradyliam5/workwrapped/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2A27D6.svg)](LICENSE)

[Deploy it](#deploy-it-to-your-organisation) · [See how it works](#how-it-works) · [Privacy](#privacy-by-design) · [Develop locally](#develop-locally) · [Contribute](CONTRIBUTING.md)

</div>

<img src="docs/images/story-collage.png" alt="Seven phone screens from one story: an intro, a year-in-motion chart, a circle of collaborators, top projects, a year in files, the defining achievement and a summary card" width="100%">

## What it is

WorkWrapped reads a person's own email metadata, calendar, Teams chats, files, Planner and To Do
tasks, finds the projects and moments that mattered, and tells the story in up to 15 short animated
scenes they can play, correct and choose to share.

It's a celebration and an evidence-backed look back. It is not a productivity dashboard, a
monitoring tool or an appraisal system: there are no rankings, message volume is never treated as
output, and scheduled meeting time is never called attendance.

- **Runs as the employee, for the employee.** Everything is read with their own delegated sign-in
  and analysed in their browser. Someone who starts in Microsoft 365 Copilot can have the
  organisation's own server build it for them instead: in memory, on their behalf, saved only to their
  OneDrive, with nothing but build progress kept. Admins can't open anyone's report.
- **Deterministic first.** Numbers, projects and milestones come from plain, explainable analytics.
  Every figure has a "how we counted" definition, and incomplete sources are shown as lower bounds.
- **AI is optional and can't change the facts.** Microsoft 365 Copilot can sharpen names and wording
  through validated patches; it can never alter a metric or invent an achievement.
- **Free to run.** Azure free tiers and licences you already have. Paid research is opt-in, capped
  and never automatic.

## Try it in a minute

No tenant needed: the sample year follows a fictional colleague at the fictional Contoso.

```powershell
git clone https://github.com/ogradyliam5/workwrapped
cd workwrapped
corepack enable
pnpm install
pnpm --filter @workwrapped/export build:template
pnpm dev:web
```

Open http://localhost:5173 and choose **Try it with a sample year**.

## A tour

| | |
|---|---|
| <img src="docs/images/setup.png" alt="Setup page with period choices, a switch for each data source with the permission it uses, and a choice of metadata only or short previews"> | **People choose what's read.** Pick the period, switch sources on or off (each shows the exact Microsoft Graph permission it uses), choose metadata only or short previews, and leave named people out. Nothing starts until they press the button. |
| <img src="docs/images/player-desktop.png" alt="The story player on a desktop screen showing one scene in a phone-sized card with keyboard hints"> | **A story, not a dashboard.** Swipe, tap or use the keyboard. Motion respects reduced-motion settings, every scene has a text alternative, and it works on a phone, in a browser or inside Microsoft 365 Copilot. |
| <img src="docs/images/report-hub.png" alt="Report hub listing highlights with confidence labels, evidence and buttons to confirm, edit or hide each one"> | **Everything is checkable.** Each highlight shows how sure WorkWrapped is and the evidence behind it. People confirm, edit, hide, rename and merge projects, or pick their defining achievement; the story re-plans around their changes. |
| <img src="docs/images/sources.png" alt="Sources and definitions tab explaining how each number was counted and how complete each source was"> | **Honest numbers.** Every metric has a definition and a calculation, and each source reports how complete it was, including retention gaps and search limits. |
| <img src="docs/images/share.png" alt="Share page where people pick which scenes to share and download them as a single HTML file"> | **Sharing is a choice.** People pick which scenes leave their device. The download is a single self-contained HTML file with no tracking and no data beyond the chosen scenes. |
| <img src="docs/images/scene-files.png" alt="Files scene: 56+ files created or edited, shown as tiles coloured by type, with facts including 5+ from Copilot Chat and 3+ Cowork tasks" width="260"> | **It sees the work AI helped with.** Files people created with **Microsoft 365 Copilot** (saved in *Microsoft Copilot Chat Files*) and **Cowork** task outputs are read directly, and each Cowork task can become a project in the story. That work is often the clearest sign of what someone was really doing. File names are never shown in the story. |

## Deploy it to your organisation

One command in Azure Cloud Shell (or the Deploy to Azure button in the deployment guide) sets up
everything in your own tenant: the app registration, one App Service that serves the web app, and a
Teams app package you can roll out to staff.

In [Azure Cloud Shell](https://shell.azure.com) (PowerShell), signed in to your tenant:

```powershell
git clone https://github.com/ogradyliam5/workwrapped.git
cd workwrapped
./deploy/deploy.ps1 -WhatIf   # shows the plan and changes nothing
./deploy/deploy.ps1
```

Then, in about 15 minutes all told:

1. **Grant admin consent** with the link the script prints. Microsoft's default consent policy
   doesn't let people approve mail, calendar or file access themselves.
2. **Upload the Teams app** (`deploy/out/workwrapped-teams-app.zip`) in the Teams admin center and
   pin it for a pilot group with a setup policy. Staff see **My Wrapped** in Teams without doing
   anything. Or simply share the web address.
3. **Tell people about it.** The [rollout kit](docs/rollout-kit.md) has an announcement to paste,
   answers to the questions staff ask, and a summary for your data protection officer.

Re-run the same command to update; it upgrades everything in place.

See the **[deployment guide](docs/deployment.md)** for the roles you need, the permissions explained
one by one, other ways to deploy (locally, GitHub Actions, Deploy to Azure), rolling out to staff,
updating and removing it.

### What gets created

| Piece | Where | Cost |
|---|---|---|
| Web app and the optional Copilot add-on | One Azure App Service, Linux, running the release package; it serves `/config.json` and `/teams-app.zip` from its settings | Free tier: free; Team ~€12 a month; Organisation ~€56–€170 |
| One app registration | Microsoft Entra ID, single-tenant, delegated permissions only, no client secret | Free |
| Teams and Microsoft 365 app | A package you upload; nothing is published automatically | Free |

There is no database and no AI service: nothing in Azure ever holds employee data. (The
Organisation tier adds Table storage for Copilot build progress only: stage and counts, never content.)

## How it works

```mermaid
flowchart LR
  subgraph Browser["Employee's browser"]
    A[Sign in with Microsoft] --> B[Read own data<br/>Microsoft Graph]
    B --> C[Analytics engine<br/>metrics · projects · milestones]
    C --> D[Story planner<br/>up to 15 scenes]
    D --> E[Player]
    C -. optional .-> F[Copilot enrichment<br/>validated patch]
    F -.-> D
  end
  C --> G[(Private copy<br/>browser + own OneDrive)]
  G <--> H[WorkWrapped MCP server<br/>on behalf of the user]
  H <--> I[Microsoft 365 Copilot<br/>and the WorkWrapped agent]
```

1. **Acquire.** Metadata-first, delegated reads with paging, throttling, checkpoints and a coverage
   record per source ([graph-acquisition.md](docs/graph-acquisition.md)).
2. **Analyse.** Metrics, a collaboration graph, TF-IDF project discovery, milestone extraction that
   understands negation and plans ("we will go live" is not "we went live"), and weighted ranking
   with diversity rules ([analytics.md](docs/analytics.md), [metrics.md](docs/metrics.md)).
3. **Tell the story.** A deterministic planner picks scenes and writes plain, honest copy, leaving out
   anything without enough evidence ([story.md](docs/story.md)).
4. **Enrich, if you want.** AI providers return patches that are validated against the ledger before
   they're applied; metrics are off-limits to them ([providers.md](docs/providers.md)).
5. **Meet people where they work.** An MCP server lets Microsoft 365 Copilot build a person's
   story on their behalf, open it and play it inline ([mcp-apps.md](docs/mcp-apps.md)); a Copilot Studio agent handles
   invitations and questions in Teams ([platform-deployment.md](docs/platform-deployment.md)).

### Versions

| Version | Adds | Cost to run |
|---|---|---|
| **Analytics** | Everything above, with no AI | Free |
| **Standard** | Microsoft 365 Copilot sharpens project names and highlights | Included with Copilot licences |
| **Premium** | Deeper research on a few weak-evidence highlights, via Cowork or a Copilot agent | Opt-in, capped per report (target £1–£3) |

See [status.md](docs/status.md) for what is verified, what needs admin consent or licences, and
known platform limits.

## Privacy by design

- **Scoped to the person.** Delegated permissions only; never tenant-wide mailbox or Teams exports,
  never metered export APIs, never an admin's identity for anyone's report.
- **Stays with the person.** The analysis runs in their browser (or, from Copilot, in the
  organisation's own server's memory, keeping only build progress). The report lives in their browser
  and, if they choose, their own OneDrive. They can delete it at any time.
- **No tokens in the UI, no secrets on the server.** The MCP server validates every request
  server-side with Microsoft Entra ID and acts on behalf of the signed-in user, proving its own
  identity with a managed identity rather than a client secret.
- **Invitations don't collect anything.** A campaign can invite people; only the person can start
  their own Wrapped.

Details and reporting: [SECURITY.md](SECURITY.md).

## Develop locally

```powershell
pnpm install
pnpm test          # unit and integration tests
pnpm typecheck
pnpm e2e           # Playwright, desktop and mobile
pnpm demo          # sample year to out/demo: report JSON, Cowork pack, portable HTML
```

| Folder | What's in it |
|---|---|
| `packages/schema` | Versioned contracts for records, the ledger, slides and patches (zod, exported as JSON Schema) |
| `packages/graph` | Microsoft Graph acquisition and the OneDrive report store |
| `packages/analytics` | The deterministic engine |
| `packages/story` | Scene planner and copy |
| `packages/wrapped-ui` | The player and its scenes |
| `packages/providers` | Patch validation, Copilot adapters, premium hand-offs |
| `packages/export` | Share bundles and the portable HTML export |
| `packages/demo-data` | The sample year, with ground truth for tests |
| `apps/web` | The web app |
| `apps/mcp-server` | MCP server and the in-Copilot player |
| `apps/cli` | Command-line generation, patches and exports |
| `agents/` | Copilot Studio agents, the Cowork skill, Teams cards and flows, the declarative agent |
| `deploy/`, `infra/`, `scripts/` | Deployment |

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request: it covers the product rules
every change has to respect.

## Licence

[MIT](LICENSE). WorkWrapped is an independent project and isn't affiliated with or endorsed by
Microsoft. Screenshots show the sample year: the people and the company are fictional.
