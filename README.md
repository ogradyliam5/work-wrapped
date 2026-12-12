<div align="center">

<img src="docs/images/landing.png" alt="WorkWrapped landing page: the year 2026 set huge, filled with coloured monthly bands, beside the line 'Your work. Your impact. Your year.'" width="100%">

# WorkWrapped

### Your year at work, told as a short animated story.

Built in each person's own browser, from their own Microsoft 365. Free to run, and no AI required.

[![CI](https://github.com/ogradyliam5/work-wrapped/actions/workflows/ci.yml/badge.svg)](https://github.com/ogradyliam5/work-wrapped/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2A27D6.svg)](LICENSE)
[![Runs on Azure Free tier](https://img.shields.io/badge/Azure-runs%20on%20the%20Free%20tier-2A27D6.svg)](#what-it-costs)

[What people see](#what-people-see) · [What gets installed](#what-gets-installed) · [Copilot add-on](#copilot-add-on-optional) · [Deploy it](#deploy-to-your-organisation) · [Privacy](#privacy-by-design) · [Questions](#questions-people-ask)

<img src="docs/images/story.gif" alt="The sample year playing on a phone: an intro for Alex, thousands of moments of work in motion, hours of scheduled meetings, the people across four circles of work, the top project, a highlight reel, the moment that defined the year and a summary card" width="320">

</div>

## What it is

WorkWrapped reads a person's own mail metadata, calendar, Teams chats, files, Planner and To Do
tasks, finds the projects, moments and people that shaped their year, and plays it back in up to 15
short scenes they can check, correct and choose to share.

| | |
|---|---|
| 🙋 **For the person, not their manager** | It runs with their own sign-in and builds the story on their device. There is no admin view: nobody else can open a story through WorkWrapped unless the person shares it. |
| 🔢 **Numbers you can check** | Every figure says how it was counted, and highlights link to the mail, meetings and chats they came from. Meetings are "scheduled", never "attended"; message counts are never presented as output. |
| 🧮 **No AI required** | The story is built with plain, explainable rules. The optional Copilot add-on can suggest better wording, but it can't change a number or invent an achievement. |
| 💶 **Free to run** | The Free tier costs nothing. Team is about €12 a month and Organisation about €56–€170, for the whole organisation. There is no charge per person or per story. |

## What people see

| | |
|---|---|
| <img src="docs/images/setup.png" alt="Setup page: period choices with a custom period named 'Atlas launch', and a switch for each data source showing the Microsoft Graph permission it uses"> | **They choose what's read.** A calendar year, the last 12 or 6 months, or any dates with a name of their own ("Atlas launch", "First year in the team"). Each source can be switched off, and shows the permission it uses. Nothing is read until they press the button. |
| <img src="docs/images/player-desktop.png" alt="The story player on a desktop: a tall story card showing the people Alex worked with across circles of work, with 'How we counted' open in a panel beside it"> | **A story, not a dashboard.** Tap, swipe or use the keyboard. On a desktop the card fills the window's height and "How we counted" opens beside it. Motion follows the reduced-motion setting and every scene has a text alternative. |
| <img src="docs/images/report-hub.png" alt="Report hub for Alex's last 12 months, with highlights labelled by confidence and buttons to confirm, edit or hide each one"> | **Everything can be corrected.** Each highlight shows how sure WorkWrapped is and the evidence behind it. People confirm, edit or hide highlights, rename and merge projects, or pick the moment that defined their year; the story is rebuilt around their changes. |
| <img src="docs/images/sources.png" alt="Sources and definitions tab: how much of each source was read, and how every number was counted"> | **Honest numbers.** Each source reports how much of it was read and any gaps, such as mail removed by a retention policy. Every number has its definition. |
| <img src="docs/images/share.png" alt="Share page: a picture and an editable caption built from the chosen scenes, with buttons for a Teams channel or chat, Viva Engage and LinkedIn, above the list of scenes with a switch for each"> | **Sharing is a choice.** People pick the scenes that leave their device. They can download one self-contained HTML file, or post a picture and caption to a Teams channel or chat, Viva Engage or LinkedIn. WorkWrapped never posts for them and needs no extra permission: it opens the app, and they choose the audience and send. Nothing shared carries tracking, evidence links or message excerpts. |

<div align="center">

<img src="docs/images/share-card.png" alt="The picture WorkWrapped makes for a post: 'Alex's 2026' on a deep blue square with four highlights from the scenes Alex chose" width="360">

*The picture made for a post, from the scenes the person chose.*

</div>

## Try it in a minute

No tenant needed: the sample year follows Alex, a fictional colleague at the fictional Contoso.
You need Node 22.13 or later.

```powershell
git clone https://github.com/ogradyliam5/work-wrapped.git
cd work-wrapped
corepack enable
pnpm install
pnpm --filter @workwrapped/export build:template
pnpm dev:web
```

Open http://localhost:5173 and choose **Try it with a sample year**.

## What gets installed

Everything is created inside your own Azure subscription and Microsoft 365 tenant. Nothing runs
anywhere else, and you can remove all of it in three steps.

| Where | What is created | What it does |
|---|---|---|
| **Azure**, in one resource group | **One App Service** (a plan and a web app) | Hands the web app's files to people's browsers, plus its settings (`/config.json`) and the Teams app package (`/teams-app.zip`). Without the Copilot add-on it is only a file server: people's browsers read Microsoft 365 directly, and the server isn't in that path. |
| **Azure**, same resource group | **One managed identity** | Lets the server prove who it is to Microsoft Entra without a password, so there is no client secret to leak or rotate. |
| **Microsoft Entra ID** | **One app registration**, "WorkWrapped" | Signs people in. Single tenant, with delegated permissions only: it can act only as the signed-in person and sees only what they can already see. |
| **Teams** (you upload it) | **One app**, "My Wrapped" | A personal tab that opens the same web app inside Teams, Outlook and the Microsoft 365 app. Optional: people can use the web address instead. |
| Organisation tier only | A small storage table, and autoscale | Progress of Copilot add-on builds (stage and counts, never content), so any server instance can answer. |

**What is not installed**

- No database, and no copy of anyone's mail, chats, files or stories.
- No client secret or stored password.
- No AI model or AI service. Stories are built by rules that run in the browser.
- No admin console, no reporting on staff, no bulk export.
- No application permissions, so nothing can read a mailbox in the background.

**Where each thing lives**

| Thing | Where it lives |
|---|---|
| Mail, calendar, chats, files, tasks | Where they already are, in Microsoft 365. The person's browser reads them and keeps no copy. |
| The finished story | The person's own browser and, if they choose, their own OneDrive (`/WorkWrapped`). They can delete it at any time. |
| Sign-in tokens | The person's browser. The server stores none. |
| On the server | The app's files and its settings. No content and no tokens at rest. |

The permissions it asks for are [listed one by one, with the reason for each](docs/deployment.md#permissions-workwrapped-asks-for).
[Removing it](docs/deployment.md#removing-workwrapped) means deleting the Teams app, the resource group and the app registration.

## Copilot add-on (optional)

WorkWrapped is complete without it. The add-on is for organisations that have Microsoft 365 Copilot
and want people to be able to ask for their story in Copilot chat.

| | Without the add-on | With the add-on |
|---|---|---|
| **Where people open it** | The web address, or the **My Wrapped** tab in Teams | The same, plus by asking in Microsoft 365 Copilot chat |
| **Where the story is built** | On the person's own device | For a story asked for in Copilot: on your own App Service, in memory, on the person's behalf. The data is dropped when the build ends. |
| **Where it's saved** | The person's browser, and their OneDrive if they choose | The person's OneDrive |
| **What AI does** | Nothing. No AI is involved. | Copilot holds the conversation and can suggest clearer wording. Each suggestion is checked against the facts before it's applied, and numbers are off-limits to it. The story itself is still built by the same rules. |
| **Licence needed** | Microsoft 365 | A Microsoft 365 Copilot licence, only for the people who use it in Copilot chat. Everyone else carries on as before. |
| **Extra Azure resources** | | None. It runs on the same App Service. |
| **Extra setup** | | One guided step, about ten minutes (below). |

**What the agent actually is**

It is a **declarative agent for Microsoft 365 Copilot**: a small definition that travels inside the
Teams app package, backed by your own App Service. Copilot Studio isn't used: nothing is built or
hosted there, and you need no Power Platform environment or Copilot Studio licence.

| Piece | What it is | Where it lives |
|---|---|---|
| **The agent** | Two small files: the agent's name, instructions and starter prompts, and a pointer to your server | Inside `teams-app.zip`. You upload it to your organisation's app catalogue, and it appears in Copilot under agents. |
| **The brain** | Microsoft 365 Copilot. WorkWrapped adds no AI model of its own. | Microsoft 365, under your existing Copilot licences |
| **The server it calls** | The same App Service that serves the web app, answering Copilot at `/mcp` | Your Azure subscription |
| **Single sign-on** | One registration, so Copilot can call the server as the signed-in person | The Teams Developer Portal, tied to the WorkWrapped app registration in Microsoft Entra |
| **The story it builds** | The same story as the web app, from the same rules | The person's own OneDrive (`/WorkWrapped`) |

How a request flows: the person asks the agent → Copilot calls your App Service with the person's
own sign-in → the server reads their Microsoft 365 on their behalf, builds the story in memory and
saves it to their OneDrive → it sends back the story player, which Copilot shows in the chat.

If you don't tick the Copilot box, none of this exists: the package holds only the **My Wrapped** tab.

**What it looks like in Copilot chat**

1. The person adds the WorkWrapped agent and says "Open my Wrapped".
2. The agent asks which period, and whether to read metadata only or short previews too.
3. Copilot shows exactly what it is about to run and waits for the person to confirm.
4. A progress card counts up as their year is read: emails, meetings, chat messages, files.
5. The story plays in the chat, with **Play full screen** and **Export**.

This was run end to end in a real tenant in December 2026, on the Free tier.

**Setting it up.** Tick the Copilot box in the deployment form. It needs one guided step after
deploying, because Microsoft requires single sign-on for Copilot to be registered in the Teams
Developer Portal: the deployment's outputs link to the page and list the values to enter, and you
then deploy again with the two values it gives back ([how](docs/deployment.md#the-copilot-add-on)).
Then download `/teams-app.zip` again, upload the new version in the Teams admin center, and check
under **Agents** in the Microsoft 365 admin center that WorkWrapped is available to the people you
chose.

## Deploy to your organisation

About 15 minutes, from a button. You need an Azure subscription and someone who can grant admin
consent ([the roles, task by task](docs/deployment.md#roles-you-need)).

[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2Fogradyliam5%2Fwork-wrapped%2Fv1.1.0%2Finfra%2Fportal.json/createUIDefinitionUri/https%3A%2F%2Fraw.githubusercontent.com%2Fogradyliam5%2Fwork-wrapped%2Fv1.1.0%2Finfra%2FcreateUiDefinition.json)

<img src="docs/images/deploy.gif" alt="The whole deployment in about half a minute: the Deploy to Azure button, the four-step form recommending Free for 50 people, the finished deployment's Outputs, the nextStepCommand pasted into Azure Cloud Shell, Cloud Shell asking to sign in once more with a code, 'WorkWrapped is deployed' with the next steps, and the live landing page" width="100%">

*A real deployment into a test tenant, start to finish (identifiers covered).*

1. **Click the button and answer two questions.** The form asks roughly how many people will use it
   and whether you want the Copilot add-on. It recommends a tier and shows the monthly estimate, which
   you can change. Free is the default. This creates the App Service and its managed identity.
2. **Paste one line into Cloud Shell.** The Azure portal can't create the Microsoft Entra app
   registration itself, so the finished deployment's **Outputs** give you a single `nextStepCommand`
   line. Click the **Cloud Shell** (`>_`) icon at the top of the portal and paste it. It asks you to
   sign in once more with a code (Microsoft Graph doesn't accept Cloud Shell's automatic sign-in for
   app registrations), runs for about a minute, and prints your admin consent link, the app's address
   and the Teams app package's address.
3. **Grant admin consent** with the link it prints. Microsoft's default consent policy doesn't let
   people approve mail, calendar or file access themselves.
4. **Upload the Teams app** (optional). Download it from `https://<your app>/teams-app.zip`, upload
   it in the Teams admin center and pin it for a pilot group with a setup policy. Staff then see
   **My Wrapped** in Teams. Or just share the web address. Adding Copilot? Finish
   [its step](#copilot-add-on-optional) first, so the package includes the agent.
5. **Tell people.** The [rollout kit](docs/rollout-kit.md) has an announcement to paste, answers to
   the questions staff ask, and a summary for your data protection officer.

### What it costs

| Tier | Roughly for | What it deploys | Per month |
|---|---|---|---|
| **Free** (default) | Trying it, up to ~100 people | App Service F1: 60 CPU minutes and about 165 MB of data served a day, so roughly 150 first visits a day. It pauses for the rest of the day when the quota runs out, and never bills. The Copilot add-on builds one story at a time. | €0 |
| **Team** | Up to ~2,000 | App Service B1, always on; several Copilot builds at once | ~€12 |
| **Organisation** | 2,000+ | App Service P0v3 with autoscale (1 to 3 instances), and Table storage for Copilot build progress | ~€56–€170, plus a few cents for storage |

Prices are Azure's retail prices for North Europe on 8 December 2026, in euro; the portal form and
Cloud Shell installer show the same estimates in US dollars. A custom domain needs Team or above. To
change tier later, use **Redeploy** on the deployment in the Azure portal, or run the Cloud Shell
script with `-Tier`: both keep your Entra registration, custom domain and Copilot settings. Clicking
the button afresh starts from the defaults.

### Prefer one terminal step?

Open [Azure Cloud Shell](https://shell.azure.com) (PowerShell) and paste:

```powershell
irm https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.1.0/deploy/install.ps1 | iex
```

It asks the same headcount and Copilot questions, handles 0 Free (F1) quota by offering another
region or Team, and deploys the App Service and Entra app registration together. Or clone a release
tag and run `./deploy/deploy.ps1 -WhatIf`:

```powershell
git clone https://github.com/ogradyliam5/work-wrapped.git; cd work-wrapped
git checkout v1.1.0                  # a release: its template runs its own package
./deploy/deploy.ps1 -WhatIf          # see what it would do, then run with -Tier free|team|organisation
```

Some parts haven't been tried in a real tenant yet, such as App Service fetching the release package
from GitHub. The deployment guide [lists each one with its fallback](docs/deployment.md#not-yet-verified-in-a-real-tenant),
along with each permission explained, updating and removing it.

## Privacy by design

- **Built in the browser.** Stories are built on the person's own device, in a background worker.
  Copilot builds run on your own App Service, in memory, and the data is dropped when the build ends.
- **Kept by the person.** A story is stored in their own browser and, if they choose, their own
  OneDrive (`/WorkWrapped`). They can delete it at any time.
- **No admin view.** Every read is delegated: WorkWrapped acts only as the signed-in person and sees
  only what they can already see. There is no admin view and no bulk export. A copy saved to
  OneDrive is covered by your organisation's usual compliance tools (retention, eDiscovery), like any
  other file there.
- **Nothing kept on the server.** No tokens and no content at rest. The server proves its identity
  with a managed identity, not a client secret; on the Organisation tier it keeps only build progress
  (stage and counts).

More in [SECURITY.md](SECURITY.md).

## How it works

```mermaid
flowchart LR
  subgraph device["The person's browser or Teams tab"]
    app["Web app"] --> worker["Background worker<br/>read · analyse · plan"]
    worker --> player["Story player"]
  end
  subgraph azure["Your Azure subscription"]
    appsvc["One App Service<br/>the web app, /config.json, /teams-app.zip"]
    addon["Copilot add-on<br/>(the same App Service)"]
  end
  msgraph["Microsoft Graph<br/>their own data, delegated"]
  onedrive[("Their OneDrive<br/>/WorkWrapped")]
  copilot["Microsoft 365 Copilot"]
  appsvc -- "serves" --> app
  worker -- "reads as the person" --> msgraph
  app -. "saves a copy, if they choose" .-> onedrive
  copilot -- "as the person" --> addon
  addon -- "on their behalf" --> msgraph
  addon -- "saves the story" --> onedrive
```

1. **Read.** Metadata first, with delegated permissions, paging and throttling handled, and a record
   of how complete each source is ([graph-acquisition.md](docs/graph-acquisition.md)).
2. **Analyse.** Metrics, collaborators, projects grouped from mail, meetings, chats, files and tasks,
   and milestones that tell a plan from a done thing ("we will go live" is not "we went live")
   ([analytics.md](docs/analytics.md), [metrics.md](docs/metrics.md)).
3. **Tell the story.** A planner picks up to 15 scenes and writes plain copy, leaving out anything
   without enough evidence ([story.md](docs/story.md)).
4. **Polish, if you want.** Copilot suggests wording as a patch, which is checked against the facts
   before it's applied ([providers.md](docs/providers.md), [mcp-apps.md](docs/mcp-apps.md)).

[architecture.md](docs/architecture.md) has the details, and [status.md](docs/status.md) what has been
verified so far.

## Questions people ask

<details>
<summary><b>Does it use AI?</b></summary>

Not unless you add the Copilot option. Stories are built by plain rules you can read in this
repository, and every number says how it was counted. With the Copilot add-on, Copilot can suggest
wording; it can't change a number or add an achievement.
</details>

<details>
<summary><b>Can a manager or IT see someone's story?</b></summary>

Not through WorkWrapped: it has no admin view and no way to open someone else's story. A copy a
person saves to their OneDrive is a file like any other there, so your organisation's usual
compliance tools (retention, eDiscovery) apply to it.
</details>

<details>
<summary><b>Does any data leave our tenant?</b></summary>

No personal data does. The browser reads Microsoft 365 with the person's own sign-in, and the story stays in their
browser or their OneDrive. The App Service is in your own Azure subscription. Data leaves only if
a person chooses to share scenes themselves.
</details>

<details>
<summary><b>What does it cost per person?</b></summary>

Nothing per person. You pay only for the App Service tier you pick: €0 on Free, about €12 a month on
Team, about €56–€170 on Organisation. Free pauses for the rest of the day if its daily quota runs out
and never bills.
</details>

<details>
<summary><b>Do people need a Copilot licence?</b></summary>

No. Only people who want to ask for their story inside Microsoft 365 Copilot chat need one, and only
if you turned the add-on on.
</details>

<details>
<summary><b>Is it used to measure performance?</b></summary>

No. There are no scores, no rankings and no comparison between
people. Meetings are "scheduled", never "attended", and message counts are never presented as output.
</details>

<details>
<summary><b>How do we remove it?</b></summary>

Delete the Teams app, the Azure resource group and the app registration
([the steps](docs/deployment.md#removing-workwrapped)). People's stories are their own files;
WorkWrapped never kept a central copy.
</details>

## Scales to heavy mailboxes

Built for people with hundreds of thousands of emails and files a year. It is tested against a
simulated Microsoft Graph; a very large real mailbox has not been run through it yet.

- **No caps.** Every email, meeting and chat in the period is read, however many there are. The only
  limit is 30 minutes of reading in total, for extreme cases.
- **Parallel but polite.** Mail is read a month at a time, several months at once, within Outlook's
  limit of four requests at a time per mailbox, and Microsoft's requests to slow down are honoured.
  Mail is counted up front where Outlook allows it, so progress can show how much is left (not yet
  confirmed on a real tenant; without a count, progress simply counts up).
- **In the background.** Reading and analysis run in a Web Worker, so the page stays responsive on a
  laptop or a phone.
- **Exact numbers.** A number is exact once its source has been read in full. "At least" appears only
  for a real gap: a source that stopped partway, history lost to a retention policy, or access
  denied. The Sources tab says which. Files are the one known exception: they come from Microsoft
  Search, which can miss a few, and the footnote says so.

## Develop locally

```powershell
pnpm install
pnpm test          # unit and integration tests
pnpm typecheck
pnpm e2e           # Playwright, desktop and mobile
pnpm demo          # the sample year to out/demo: the report as JSON and a portable HTML story
```

| Folder | What's in it |
|---|---|
| `packages/schema` | Versioned contracts for records, the ledger, slides and patches (zod, exported as JSON Schema) |
| `packages/graph` | Microsoft Graph reading and the OneDrive report store |
| `packages/analytics` | The analytics engine |
| `packages/story` | The scene planner and its copy |
| `packages/pipeline` | One pipeline from sign-in to story, used by the browser's worker and the server, and the period rules |
| `packages/wrapped-ui` | The player and its scenes |
| `packages/providers` | Checking and applying Copilot's wording patches |
| `packages/export` | Share bundles and the portable HTML export |
| `packages/demo-data` | The sample year, with ground truth for tests |
| `apps/web` | The web app |
| `apps/mcp-server` | The server: the web app, `/config.json`, `/teams-app.zip` and the Copilot add-on |
| `apps/cli` | Command-line generation, patches and exports |
| `agents/` | The declarative agent for Microsoft 365 Copilot and the JSON Schemas |
| `infra/`, `deploy/` | The Bicep templates, the portal form and the Cloud Shell scripts |

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request: it covers the product rules
every change has to respect.

## Licence

[MIT](LICENSE). WorkWrapped is an independent project and isn't affiliated with or endorsed by
Microsoft. The screenshots show the sample year: the people and the company are fictional. The
deployment recording is of a test tenant.
