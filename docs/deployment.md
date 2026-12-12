# Deploying WorkWrapped in your organisation

WorkWrapped is a private, personal story of each person's working year in Microsoft 365. You deploy it into **your
own** Azure subscription and Microsoft 365 tenant, then share it with staff. Each person builds their own story, in
their own browser, from data they can already see. Nobody else, including you as the administrator, can see it unless
that person chooses to share it.

This guide is for the IT administrator. Expect about ten minutes, plus waiting for admin consent and Teams app
approval.

- [What gets deployed](#what-gets-deployed)
- [Tiers and what they cost](#tiers-and-what-they-cost)
- [Roles you need](#roles-you-need)
- [Permissions WorkWrapped asks for](#permissions-workwrapped-asks-for)
- [Option A: Deploy to Azure (Azure portal)](#option-a-deploy-to-azure-azure-portal)
- [Option B: Azure Cloud Shell (single step)](#option-b-azure-cloud-shell-single-step)
  - [Inspecting first or running deploy.ps1 directly](#inspecting-first-or-running-deployps1-directly)
  - [Upgrading from 0.x](#upgrading-from-0x)
- [Option C: GitHub Actions from a fork](#option-c-github-actions-from-a-fork)
- [After deploying: admin consent](#after-deploying-admin-consent)
- [Rolling out: the Teams app](#rolling-out-the-teams-app)
- [The Copilot add-on](#the-copilot-add-on)
- [Security model](#security-model)
- [Changing tier and updating](#changing-tier-and-updating)
- [Removing WorkWrapped](#removing-workwrapped)
- [Troubleshooting](#troubleshooting)
- [Not yet verified in a real tenant](#not-yet-verified-in-a-real-tenant)
- [Reference: deploy.ps1 parameters](#reference-deployps1-parameters)
- [The hosted service (multiTenant)](#the-hosted-service-multitenant)
- [Reference: the release contract](#reference-the-release-contract)
- [For maintainers: releasing](#for-maintainers-releasing)

## What gets deployed

```mermaid
flowchart LR
  subgraph device["A person's browser or Teams tab"]
    app["WorkWrapped web app<br/>(builds the story on the device)"]
  end
  subgraph azure["Your Azure subscription: one resource group"]
    appsvc["App Service (Linux, Node 24)<br/>web app, /config.json, /teams-app.zip<br/>Copilot add-on (MCP server)"]
    mi["Managed identity"]
  end
  subgraph m365["Your Microsoft 365 tenant"]
    entra["Microsoft Entra ID<br/>WorkWrapped app registration"]
    graph["Microsoft Graph<br/>mail, calendar, chats, files, tasks"]
    onedrive[("The person's own OneDrive<br/>/WorkWrapped")]
    copilot["Microsoft 365 Copilot<br/>(optional add-on)"]
  end
  appsvc -- "serves the app" --> app
  app -- "signs in as the person" --> entra
  app -- "reads their own data (delegated)" --> graph
  app -- "saves the story" --> onedrive
  copilot -- "the person's token (Entra SSO)" --> appsvc
  appsvc -- "on behalf of the person" --> graph
  mi -. "federated credential, no secret" .-> entra
```

| Piece | What | Notes |
|---|---|---|
| App Service | plan `asp-<name>` and app `<name>-<suffix>` (Linux, Node 24) | Runs straight from the release package (`WEBSITE_RUN_FROM_PACKAGE`). Serves the web app with a strict Content Security Policy, its settings at `/config.json`, the Teams app package at `/teams-app.zip`, and, with the add-on, the MCP server Microsoft 365 Copilot talks to. HTTPS only, TLS 1.2+, no FTP or basic-auth publishing. |
| Managed identity | `id-<name>` | How the server signs in to Microsoft Entra for the on-behalf-of exchange (a federated credential) and, on Organisation, to Table storage. There is no client secret. |
| App registration | **WorkWrapped** (one registration) | Single tenant, delegated permissions only. The web app signs people in with it and the server exchanges their token with it, so one consent covers both. Created with the Microsoft Graph Bicep extension and found again by its `uniqueName` on every deployment, so redeploying never makes a duplicate. |
| Organisation only | storage account `st<suffix>` with a `workwrappedjobs` table, and autoscale | Build progress for Copilot add-on builds (stage, percentage, counts; never content), so any instance can answer. |
| Teams / Microsoft 365 app | `https://<your app>/teams-app.zip` | Built by the server from its own settings: a "My Wrapped" personal tab and, once the add-on's sign-on step is done, the WorkWrapped agent for Microsoft 365 Copilot. You upload it; nothing is published automatically. |

No resource stores anyone's mail, chats, files or stories. The template holds no secrets. The only key, which signs
15-minute export links, is created by the server itself on its own storage (`/home/data/link-secret`) the first time
it starts, and kept across restarts, redeployments and tier changes.

### Where the app's package comes from

App Service runs straight from the release's `workwrapped-app.zip`: the template sets `WEBSITE_RUN_FROM_PACKAGE` to
its address on the GitHub release (`packageUrl`). App Service keeps no copy of its own: it downloads the package from
that address again every time the app starts or scales out, not only when you deploy, so it runs whatever the release
holds at that moment. Immutable releases are therefore recommended for the repository the package comes from
(WorkWrapped's, or your fork's with `-Repository`): a GitHub setting under which a published release's files can't be
replaced and its tag can't be moved. To pin a copy instead, use the Cloud Shell fallback in
[Not yet verified](#not-yet-verified-in-a-real-tenant): `az webapp deploy` uploads the package you downloaded to the
app itself, and the app runs that copy until the next deployment sets `packageUrl` again.

## Tiers and what they cost

Prices are from Azure's retail price API for North Europe on 2026-12-08, at 730 hours a month, in euro. The Deploy to
Azure wizard and Cloud Shell installer show the same estimates in US dollars (Azure's base currency: about $0, $13 and
$60 to $180) and link to the [Azure pricing calculator](https://azure.microsoft.com/pricing/calculator/) for your
region and currency.

| Tier | Roughly for | What it deploys | Per month |
|---|---|---|---|
| **Free** (default) | Trying it, up to ~100 people | App Service F1: 60 CPU minutes a day and about 165 MB outbound a day. The web bundle is about 1 MB compressed, so that is roughly 150 first visits a day. The Copilot add-on builds one story at a time. | €0 |
| **Team** | Up to ~2,000 | App Service B1, always on, several Copilot builds at once | ~€12 |
| **Organisation** | 2,000+ | App Service P0v3 with autoscale (1 to 3 instances), and Table storage for Copilot build progress | ~€56–€170, plus a few cents for storage |

- **Free never bills.** When it uses its daily quota it pauses for the rest of the day and starts again the next day.
  The first visit after a quiet spell can take up to a minute while it wakes up.
- **Custom domains need Team or above**, with a free managed certificate. Free uses its `azurewebsites.net` address.
- The wizard and Cloud Shell installer recommend Free up to 100 people, Team up to 2,000 and Organisation above that; you can choose any tier.
- The app registration, the Teams app and the managed identity cost nothing. The Copilot add-on is included for
  people with a Microsoft 365 Copilot licence (see [costs](costs.md)).

## Roles you need

| Task | Role |
|---|---|
| Deploy (Azure part) | **Contributor** on the resource group or subscription. Organisation also assigns its managed identity a role on the storage account, which needs **Owner**, **User Access Administrator** or **Role Based Access Control Administrator**. |
| Deploy (the app registration, created as you) | **Application Developer**, or a tenant that lets users register applications (you then own it). Updating a registration someone else created needs **Application Administrator** or **Cloud Application Administrator**. |
| Grant admin consent | **Cloud Application Administrator** or **Application Administrator** (or Privileged Role Administrator / Global Administrator) |
| Upload the Teams app and assign it | **Teams Administrator** |
| Copilot add-on's single sign-on registration | Anyone with Teams Developer Portal access (approval happens when the app is uploaded) |

## Permissions WorkWrapped asks for

All Microsoft Graph permissions are **delegated**: WorkWrapped acts only as the signed-in person and sees only what
they can already see. There are no application permissions.

**Admin consent is needed in practice.** Microsoft's default user-consent policy doesn't let people approve mail,
calendar, chat or files access themselves, so without admin consent staff see "Need admin approval".

| Permission | Why | Admin only |
|---|---|---|
| `User.Read`, `openid`, `profile` | Sign in and show the person's name | No |
| `offline_access` | Stay signed in; a Copilot add-on build renews its token for as long as it runs | No |
| `MailboxSettings.Read` | Time zone and working hours, so dates are right | No |
| `Mail.ReadBasic` | Count emails and see who the person works with (subject, people, dates; no bodies) | No |
| `Mail.Read` | Graph's short preview when the person chooses "metadata and short previews". Bodies and attachments are never downloaded. | No |
| `Calendars.ReadBasic`, `Calendars.Read` | Meeting time, recurring series and meeting circles (Basic for metadata only) | No |
| `Chat.Read` | One-to-one and group chats the person is in: who and when | No |
| `Files.Read.All` | Find documents the person created or edited (search) | No |
| `Files.ReadWrite` | Save the story to the person's own OneDrive folder `/WorkWrapped` | No |
| `Tasks.Read` | Planner and To Do tasks the person completed | No |
| `ChannelMessage.Read.All` | Channel posts the person wrote (a source that's off unless the person turns it on) | **Yes** |
| `access_as_user` (exposed by WorkWrapped) | The web app and, with the add-on, Copilot call the server as the person | No |

## Option A: Deploy to Azure (Azure portal)

[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2Fogradyliam5%2Fwork-wrapped%2Fv1.0.3%2Finfra%2Fportal.json/createUIDefinitionUri/https%3A%2F%2Fraw.githubusercontent.com%2Fogradyliam5%2Fwork-wrapped%2Fv1.0.3%2Finfra%2FcreateUiDefinition.json)

The button opens a step-by-step form in the Azure portal using `infra/portal.json` (Azure resources only — App Service,
managed identity, optional custom domain, and Organisation Table storage/autoscale):

1. **Basics**: subscription, resource group, region and a short name.
2. **Your organisation**: roughly how many people will use it, and whether you want the Copilot add-on.
3. **Size**: the recommended tier with its monthly estimate, which you can change. Free is the default. (If a new
   subscription reports `SubscriptionIsOverQuotaForSku` for Free F1 in that region, pick another region or Team.)
4. **Review and create.**

When the portal deployment finishes, open **Outputs** and copy `nextStepCommand`, then click the **Cloud Shell** (`>_`)
icon in the top bar of the Azure portal (PowerShell) and paste it.

The script asks you to sign in once more: it prints a code and the page to enter it on
(`https://login.microsoft.com/device`); choose the same account. Microsoft Graph doesn't accept Cloud Shell's
automatic sign-in for creating app registrations, so the script runs `az login --use-device-code` for you when it sees
that sign-in. It changes no Azure CLI settings.

Why the one-line Cloud Shell follow-up? The Azure portal refuses Microsoft Graph Bicep extension calls with
`Authorization_RequestDenied` even for a Global Administrator, and so does Cloud Shell's automatic sign-in; the Azure
CLI signed in with `az login` on the same account succeeds. `nextStepCommand` runs `infra/main.bicep` with the exact same resource names and carried-over portal choices,
creates the **WorkWrapped** Microsoft Entra app registration (no client secret), wires its client id into App Service,
and prints the links you need:

| Output | What to do with it |
|---|---|
| `nextStepCommand` (portal output) | Paste into Azure Cloud Shell (`>_`) to create the Entra app registration and print the links below. |
| `adminConsentUrl` | Give it to a Cloud Application Administrator (see [admin consent](#after-deploying-admin-consent)). |
| `appUrl` | WorkWrapped's address. Share it, or use the Teams app. |
| `teamsAppPackageUrl` | Download the Teams app package (see [rolling out](#rolling-out-the-teams-app)). |
| `copilotNextStep`, `copilotSsoRegistration` | With the add-on: where to do its one remaining step, and the values to enter (see [the Copilot add-on](#the-copilot-add-on)). |
| `customDomainVerificationId` | For a custom domain: the value of its `asuid` TXT record. |

The button points at the template and form of one release (the tag in the link), never at `main`, and each release's
`portal.json` pins both that release's `workwrapped-app.zip` and its `deploy/install.ps1`.

## Option B: Azure Cloud Shell (single step)

To deploy both the Azure resources and the Entra app registration in a single terminal step, open
[Azure Cloud Shell](https://shell.azure.com) (PowerShell) and paste:

```powershell
irm https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.0.3/deploy/install.ps1 | iex
```

The installer walks through the same choices in your terminal (headcount, Copilot add-on, recommended tier with monthly
estimates in euro and US dollars, region, optional custom domain, short name), downloads that release tag's
`infra/main.bicep` and `deploy/deploy.ps1`, deploys everything with `az deployment group create`, saves
`deployment.json` and `workwrapped-teams-app.zip` to `./workwrapped-out`, and prints `adminConsentUrl`, `appUrl` and
`teamsAppPackageUrl`.

Before it deploys, it asks you to sign in once more with a code, for the reason given under
[Option A](#option-a-deploy-to-azure-azure-portal): Microsoft Graph doesn't accept Cloud Shell's automatic sign-in.

If your subscription has 0 quota for App Service Free (F1) in the chosen region (`SubscriptionIsOverQuotaForSku`, which
is common on new subscriptions), the installer catches it and lets you pick another region on Free or switch to Team
(B1) immediately without starting over.

To skip the prompts (for example when changing tier or finishing Copilot single sign-on), pass parameters directly —
every option you don't pass is kept from the last deployment:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.0.3/deploy/install.ps1))) -Tier team
```

### Inspecting first or running deploy.ps1 directly

If you prefer to clone the release tag and inspect the template or run `-WhatIf` locally (PowerShell 7.2+ and Azure CLI
2.70+) or in Cloud Shell:

```powershell
git clone https://github.com/ogradyliam5/work-wrapped.git
cd work-wrapped
git checkout v1.0.3                       # a release tag: its template runs its own package
./deploy/deploy.ps1 -WhatIf               # what it would do (Azure resources only; see below)
./deploy/deploy.ps1 -Tier team            # or free (default) or organisation; add -CopilotAddOn
```

`deploy/deploy.ps1` saves its outputs (`deployment.json`, no secrets) and `workwrapped-teams-app.zip` to `deploy/out/`.
`-WhatIf` uses Azure's what-if, which can't preview Microsoft Graph resources: it lists the Azure resources only. The
app registration is always the one named by its `uniqueName`, so it is updated, never duplicated.

### Upgrading from 0.x

Earlier versions used a Static Web App for the web app, a separate App Service app for the server
(`<name>-mcp-<6 characters>`, on the plan `asp-<name>`), two or three app registrations found by display name
("WorkWrapped Web", "WorkWrapped API", "WorkWrapped Copilot Connector") and a client secret. This version creates one
new App Service app and one new registration, "WorkWrapped", keyed by `uniqueName`.

The script doesn't keep a 0.x deployment's values (its parameters were different, and its single sign-on URI belongs
to the old registration): it takes only the region, from the resource group. Pass `-Tier` (0.x's `-Sku` isn't carried
over) and, with the add-on, finish its [single sign-on step](#the-copilot-add-on) again for the new registration.

The old server app is **not** removed by the upgrade. It keeps running on the same plan, which this version reuses,
so it shares the plan's capacity (on Free, its 60 CPU minutes a day), and its settings still hold the old client secret
(`WW_ENTRA_CLIENT_SECRET`). The script finds it and prints a warning with the exact command; once the new deployment
works, run it:

```powershell
az webapp delete -g <resource group> -n <name>-mcp-<6 characters>
```

The script also lists any old registrations (`az ad app delete --id <app id>`, which also removes the old client
secret) and an old Static Web App (`az staticwebapp delete`), with the commands to remove them. It never deletes
anything itself.

## Option C: GitHub Actions from a fork

`.github/workflows/deploy.yml` runs `deploy/deploy.ps1` from a manual trigger, signed in to Azure with OpenID Connect
(no stored credentials). Its header lists the one-time set-up: a workflow identity with a federated credential,
Contributor (and Role Based Access Control Administrator for Organisation) on the resource group, and the Microsoft
Graph application permissions `Application.ReadWrite.OwnedBy` and `Application.Read.All` so the template can create
and update the registration. Admin consent for WorkWrapped is still granted by a person, with the link the run
prints.

## After deploying: admin consent

An administrator with the right role opens `adminConsentUrl`, reviews the permissions and accepts. The template never
grants consent itself. You can also do it in the Entra admin center: **App registrations > WorkWrapped > API
permissions > Grant admin consent**.

Then try it: open `appUrl`, sign in and build your own story.

To limit WorkWrapped to a pilot group, open **Enterprise applications > WorkWrapped > Properties**, set
**Assignment required** to **Yes**, and add the group under **Users and groups**.

## Rolling out: the Teams app

The simplest way is to share `appUrl`; it works in any modern browser.

In Teams (and Outlook and the Microsoft 365 app):

1. Download `teamsAppPackageUrl` (`https://<your app>/teams-app.zip`). The server builds it from its own settings, so
   it always names this deployment's address and registration.
2. Teams admin center > **Teams apps > Manage apps > Upload new app**. It can take a few hours to appear.
3. Decide who gets it (**Permission policies**, or **Manage apps > WorkWrapped > Users and groups**), then install and
   pin it with a **Setup policy** for your pilot group. Staff then see **My Wrapped** in Teams.

Inside Teams, WorkWrapped signs people in with Nested App Authentication (the `brk-multihub://<host>` redirect URI
the template registers). After an update with a new release, download the package again and upload it from the app's
page (**Upload file**): its version follows the release.

## The Copilot add-on

With the add-on, people with Microsoft 365 Copilot can build and play their story in Copilot chat. Microsoft requires
single sign-on to be registered in the Teams Developer Portal, which a template can't do, so there is one guided step
after the deployment:

1. Open `copilotNextStep` ([Teams Developer Portal](https://dev.teams.microsoft.com/tools)) > **Tools > Microsoft
   Entra SSO client ID registration > New client registration**, and enter the values from
   `copilotSsoRegistration`:
   - **Base URL**: `https://<your app>/mcp`
   - **Restrict usage by org**: your organisation; **Restrict usage by app**: *Any Teams app*
   - **Client ID**: the WorkWrapped registration's client id
   - **Scope**: `api://<tenant id>/<registration unique name>/access_as_user`
2. Save, and copy the **Microsoft Entra SSO registration ID** and the **Application ID URI** it shows.
3. Deploy again with those two values from Cloud Shell:
   `& ([scriptblock]::Create((irm https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.0.3/deploy/install.ps1))) -CopilotAddOn -CopilotSsoApplicationIdUri <Application ID URI> -CopilotAuthConfigId <registration ID>`
   (or `./deploy/deploy.ps1 -CopilotAddOn -CopilotSsoApplicationIdUri <Application ID URI> -CopilotAuthConfigId <registration ID>`
   from a cloned checkout).
   This adds the Application ID URI to the registration, lets the server accept Copilot's tokens and puts the agent
   into `/teams-app.zip`. (The first deployment already pre-authorised Copilot's token store and added its consent
   redirect.)
4. Download and upload the Teams app package again. In the Microsoft 365 admin center, check **Agents** so the agent
   is available to the right people.

Later deployments must keep the two values: a deployment without them leaves the registration's extra Application
ID URI out, and Copilot can no longer sign in. `deploy/deploy.ps1` (and the Cloud Shell installer when invoked with
parameters) keeps them automatically (see [changing tier](#changing-tier-and-updating)).

## Security model

- **Delegated only.** Every Graph call is made as the signed-in person and returns only what they can already see.
  There is no administrator view or bulk export.
- **Stories stay with the person.** The browser builds the story; raw mail, chat and calendar data is analysed on the
  device and discarded. The story is kept in the browser and in the person's own OneDrive. With the add-on, a build in
  Copilot runs on your App Service in memory, with the person's token held in memory only; nothing is written to disk
  except build progress (Organisation, no content).
- **No secrets.** The server signs in with its managed identity (a federated credential on the registration). The
  export-link key is created by the server on its own storage and never leaves it. Nothing secret is in the template,
  the app settings or `deployment.json`.
- **The server** accepts only Microsoft Entra tokens from your tenant for the WorkWrapped registration with the
  `access_as_user` scope, from the clients it knows (the web app and, with the add-on, Copilot's token store). It
  checks the Host header, allows CORS only for its own address and Copilot's widget origin, and sends the web app with
  a strict Content Security Policy (scripts only from itself; network calls only to itself, Microsoft Graph,
  Microsoft sign-in and SharePoint/OneDrive; framed only by Teams, Outlook and Microsoft 365).
- **Hardening options.** Assignment required and Conditional Access on the WorkWrapped enterprise app; Team or above
  with Azure Front Door or a WAF in front.

## Changing tier and updating

Every deployment sets all of the template's values again: the region, the tier, the custom domain, the Copilot
add-on and its two single sign-on values. A value that isn't given goes back to its default: the region to the
default one (which Azure refuses for resources that already exist), and the custom domain, the add-on and its single
sign-on values to off. So:

- **Cloud Shell: pass only what changes**, for example:
  `& ([scriptblock]::Create((irm https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.0.3/deploy/install.ps1))) -Tier organisation`
  (or `./deploy/deploy.ps1 -Tier organisation` from a checkout). `deploy/deploy.ps1` takes every value you don't pass
  from the newest deployment of this template in the group (portal or script) and the region from the existing resource
  group, and prints the values it kept. To turn something off, pass it: `-CopilotAddOn:$false`, `-CustomDomain ""`.
- **Portal: use Redeploy**, not the button. In the resource group, open **Deployments**, select the last WorkWrapped
  deployment and choose **Redeploy**: it opens with every value as it was; change the tier and deploy. Because
  `infra/portal.json` merges app settings without overwriting `WW_ENTRA_CLIENT_ID` or `WW_ENTRA_AUDIENCES`, changing
  tier in the portal keeps your Entra registration working immediately. (If you add a custom domain or change Copilot
  add-on / SSO settings, run `nextStepCommand` in Cloud Shell afterwards so the Entra registration's redirect URIs and
  pre-authorisation are updated too.) Clicking the Deploy to Azure button afresh starts from the defaults.

A redeployment:

- changes only the plan's size, Always On, autoscale and the Table storage;
- keeps the same resources, the same app registration (found by `uniqueName`) and its consent;
- merges the app settings, so a setting you added yourself stays;
- keeps the export-link key, so links people already have keep working.

To update to a new release, run the new release tag's Cloud Shell installer with `-Yes` (or `-Tier` if also changing
size), or `git checkout` its tag and run `./deploy/deploy.ps1` (or pass `-ReleaseTag v1.2.0`); your existing settings
are kept as above. The server keeps no user content, so nothing is lost.

Moving **down** from Organisation leaves its storage account and autoscale setting in place (the server stops using
them). Delete them in the resource group when you're ready: `az monitor autoscale delete -g <rg> -n autoscale-<name>`
and `az storage account delete -g <rg> -n <st...>`.

## Removing WorkWrapped

1. Teams admin center > **Manage apps** > WorkWrapped > **Delete**, and remove it from setup policies.
2. Azure: `az group delete -n <resource group>`.
3. The app registration: `az ad app delete --id <clientId output>`. This also removes its consent grants. (Deleted
   registrations stay in the recycle bin for 30 days; to deploy again with the same name before then, restore or
   permanently delete it first.)
4. Add-on: delete the Entra SSO registration in the Teams Developer Portal.
5. People's stories are files in their own OneDrive (`/WorkWrapped`); they can delete them, and the app has "Delete my
   data". WorkWrapped never kept a central copy.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| The deployment fails creating the app registration (`Authorization_RequestDenied`, "Insufficient privileges") | If you imported `infra/main.json` directly into the Azure portal, use the **Deploy to Azure** button (`infra/portal.json` + `nextStepCommand` in Cloud Shell) or [Option B: Azure Cloud Shell](#option-b-azure-cloud-shell-single-step) instead: the portal refuses Microsoft Graph Bicep extension calls even for Global Administrators. In Azure Cloud Shell, the automatic sign-in is refused even for a Global Administrator: run `az login --use-device-code`, then run the command again (from v1.0.3 the script does this for you). If it still fails after that, you can't register applications in this tenant: ask for the Application Developer role, or have an Application Administrator deploy. |
| "Another object with the same value for property uniqueName already exists" | The registration was deleted outside the template and is in the recycle bin. Restore it, or permanently delete it, and deploy again. |
| The first deployment fails on the federated credential or the role assignment ("principal not found") | The new managed identity hadn't replicated yet. Deploy again; it's safe. |
| `SubscriptionIsOverQuotaForSku` | The subscription has no quota for that plan in that region (new subscriptions often have 0 Free F1 quota in some regions). The Cloud Shell installer offers to pick another region on Free or switch to Team (B1); with `deploy.ps1`, pass another `-Location`, use `-Tier team`, or request quota at [aka.ms/azure-quota](https://aka.ms/azure-quota) (Provider: App Service). |
| "Need admin approval", `AADSTS65001`, `AADSTS90094` | Admin consent hasn't been granted. Open `adminConsentUrl`. |
| Sign-in fails with `AADSTS50011` (redirect URI mismatch) | The app is opened at an address the registration doesn't list (for example a custom domain added by hand). Deploy again with the domain as `customDomain`. |
| `AADSTS50105` (not assigned) | Assignment required is on and the person isn't in an assigned group. |
| The site says "stopped" or `/healthz` doesn't answer on Free | A first start takes a few minutes, or the daily CPU quota is used up (it comes back tomorrow; Team never pauses). Logs: `az webapp log tail -g <rg> -n <siteName>`. |
| The app doesn't start at all after a deployment | See whether App Service could fetch the release package: [Not yet verified](#not-yet-verified-in-a-real-tenant) has the fallback. |
| `/teams-app.zip` answers 503 | The server has no registration configured. Check the app settings `WW_ENTRA_CLIENT_ID` and `WW_ENTRA_AUDIENCES`, or deploy again. |
| Copilot keeps asking to sign in, or can't reach WorkWrapped | Finish [the add-on's step](#the-copilot-add-on) and deploy again with both values; check the registration's Base URL ends in `/mcp`. |
| A 403 from Graph for chats, files or channels | Missing consent for that permission, or the source isn't available to that person. The app marks the source unavailable and carries on. |

Still stuck? Open a [deployment help request](https://github.com/ogradyliam5/work-wrapped/issues/new?template=deployment_help.yml).
Don't include tenant ids, client ids or host names.

## Not yet verified in a real tenant

**Verified as not working in the Azure portal:** Deploying `infra/main.json` (which contains Microsoft Graph Bicep
extension resources) directly from the Azure portal fails on every Graph call with `Authorization_RequestDenied` even
for a Global Administrator, while `az deployment group validate` on `infra/main.json` with the same account, tenant,
subscription and resource group succeeds. That is why the **Deploy to Azure** button uses `infra/portal.json` (Azure
resources only) followed by its `nextStepCommand` in Cloud Shell (`infra/main.bicep`), and why
[Option B: Azure Cloud Shell](#option-b-azure-cloud-shell-single-step) runs everything in one step.

**Verified on a real tenant (Free F1):** `infra/portal.json`, `deploy/install.ps1` -> `deploy/deploy.ps1` ->
`infra/main.bicep` (Entra app registration, `api://<tenant id>/<unique name>`, managed identity federated credential,
step-2 registration, `list()` app-settings merge on a brand-new site and on portal Redeploy), and
`WEBSITE_RUN_FROM_PACKAGE` following GitHub's release redirect (`/`, `/healthz`, `/config.json`, `/teams-app.zip`).

These remaining parts are checked locally (or only tested without the Copilot add-on / custom domain),
and need a real tenant run for those specific features to confirm. Each has a fallback.

| What | Fallback if it doesn't hold |
|---|---|
| `WEBSITE_RUN_FROM_PACKAGE` follows GitHub's redirect for a release asset. | Download `workwrapped-app.zip` from the release and run `az webapp deploy -g <rg> -n <siteName> --src-path workwrapped-app.zip --type zip`, then set `WEBSITE_RUN_FROM_PACKAGE` to `1`. |
| The Application ID URI `api://<tenant id>/<unique name>` is accepted (an app can't name its own client id in a template). Tenants that enforce the `nonDefaultUriAddition` app-management restriction without its default exclusion for v2-token apps refuse it. | Ask the tenant's admin to exclude the app, or change the URI by hand to `api://<client id>` and set `WW_ENTRA_AUDIENCES` to match. |
| One registration for the web app and the API: the web app's token for its own `access_as_user` scope, and the on-behalf-of exchange using the consent granted at `#/connect` or by the admin. The web app asks for the scope by the registration's client id (`<client id>/access_as_user`), because Microsoft Entra lets an app ask for a token for itself only with that form (`AADSTS90009`); the registration lists its own `access_as_user` among its permissions (added in the second step, once its client id exists). (The earlier agent version ran with the same shape.) | Grant admin consent with `adminConsentUrl`, which covers every permission at once, `access_as_user` included. |
| The registration is written in two steps within one deployment, because Microsoft Graph refuses to pre-authorise a client for a scope created in the same request: first with its `access_as_user` scope only, then (the nested deployment `workwrapped-app-registration-step2`) the same registration, same `uniqueName` and properties, with Copilot's token store pre-authorised. Needs one real tenant deployment with the add-on to confirm Graph accepts the second declaration. On a redeployment, the pre-authorisation may be absent for the moment between the two steps. | Pre-authorise it by hand: **App registrations > WorkWrapped > Expose an API > Add a client application**, client id `ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b`, scope `access_as_user`. |
| Outlook answers `$count` on each month of mail (`/me/messages/$count?$filter=…`), so progress can say "of about N". | Nothing to do: without a count, progress simply counts up. |
| The Copilot widget origin (`<sha256 of the app's host>.widget-renderer.usercontent.microsoft`) that CORS allows, computed with the full 64-character hash. | If Copilot's widget can't call the server, set `WW_ALLOWED_ORIGINS` to the origin shown in the browser's console error. |
| A user-assigned managed identity on the F1 plan, as the federated credential for on-behalf-of. | Use Team or above for the Copilot add-on. |
| App settings merged with `list()` on a brand-new app, and the custom domain's managed certificate then SNI binding. | Deploy again; for a custom domain, add the certificate in the portal (TLS/SSL settings). |
| Teams admin center accepts the server-built package with `webApplicationInfo.resource` set to the registration's Application ID URI. | The package validates against Microsoft's published schema; the tab signs in with Nested App Authentication, which doesn't use that field. |

## Reference: deploy.ps1 parameters

The defaults are for a first deployment. On a redeployment, `-Tier`, `-Location`, `-CopilotAddOn`, `-CustomDomain` and
the two single sign-on values you don't pass are kept from the last deployment (the region from the resource group
if there is none), and the script prints them; see [changing tier](#changing-tier-and-updating).

| Parameter | Default | Purpose |
|---|---|---|
| `-Tier` | `free` | `free`, `team` or `organisation` |
| `-CopilotAddOn` | off | Add WorkWrapped to Microsoft 365 Copilot chat |
| `-Name` | `workwrapped` | Short name for the resources; any other value also names the registration "WorkWrapped (name)", so several deployments can share a tenant |
| `-Location` | `westeurope`, or the existing resource group's region | Azure region |
| `-ResourceGroup` | `rg-<Name>` | Created if missing |
| `-ReleaseTag` | the release the template names | A tag such as `v1.2.0`, or `latest` |
| `-Repository` | `ogradyliam5/work-wrapped` | Where `-ReleaseTag`'s package comes from (a fork's releases) |
| `-SubscriptionId` | current `az` context | |
| `-CustomDomain` | | Team and above: a domain whose CNAME and `asuid` TXT records exist |
| `-CopilotSsoApplicationIdUri`, `-CopilotAuthConfigId` | | The add-on's single sign-on values from the Teams Developer Portal |
| `-WhatIf` | | Show what it would do (Azure resources only) |
| `-Yes`, `-SkipHealthCheck`, `-OutDir` | | No confirmation prompt; skip the final check; where to write `deployment.json` |

## The hosted service (multiTenant)

This guide is about running WorkWrapped for your own organisation. The template can also run the **hosted service**:
one deployment that any organisation can add with one consent click, which the separate `work-wrapped-hosted`
repository deploys from a release. You don't need it for your own organisation.

| Parameter | Default | With `multiTenant: true` |
|---|---|---|
| `multiTenant` | `false` | The registration signs in work accounts from any organisation (`AzureADMultipleOrgs`) and the web app signs in with authority `organizations`. The Copilot add-on, server builds and the MCP endpoints are off (`copilotAddOn` is ignored; `/mcp`, `/.well-known/oauth-protected-resource` and `/api/*` answer 404), and the registration gets no federated credential, so the server has no way to act for anyone. |
| `operatorName` | empty | Who runs the service: named at the foot of the landing page, on the privacy and terms pages, and as the Teams app's developer. |
| `operatorContactUrl` | empty | An `https` address where people reach whoever runs it, linked beside the name. |

The output `addToOrganisationUrl` is the link an admin of any organisation opens to add WorkWrapped: Microsoft's
admin consent page at `/organizations/v2.0/adminconsent`, for exactly the delegated permissions the web app asks for
([the table above](#permissions-workwrapped-asks-for), without `access_as_user`, which the hosted web app never asks
for). The landing page shows it under "For admins: add WorkWrapped to your organisation". Microsoft sends the admin
back to `/added` (registered on the app; a redirect address can't hold a `#`), and the server forwards them to
`#/added`, which says WorkWrapped is now available and offers the Teams app package. To remove it, an organisation
deletes WorkWrapped from **Enterprise applications** in the Microsoft Entra admin center.

Not yet verified in a real tenant (as the rows [above](#not-yet-verified-in-a-real-tenant)):

| What | Fallback if it doesn't hold |
|---|---|
| A multi-tenant registration accepts the Application ID URI `api://<operator tenant id>/<unique name>`. | Change it by hand to `api://<client id>` and set `WW_ENTRA_AUDIENCES` to match; the hosted web app never asks for a token for it. |
| Microsoft's v2 admin consent endpoint accepts the bare `openid profile offline_access` beside the `https://graph.microsoft.com/...` permissions in `scope`, and the web-platform redirect address `<app>/added`. | Use `scope=https://graph.microsoft.com/.default` (every permission the registration lists) in the link. |
| Other organisations can consent to the app: many only allow apps from a verified publisher. | The operator becomes a verified publisher (Microsoft AI Cloud Partner Program, free) before inviting organisations. |

## Reference: the release contract

What a release promises to anything that deploys it (Deploy to Azure, `install.ps1`, `deploy.ps1`,
`work-wrapped-hosted`). Contract version 1, from release 1.0. Later releases only add: a field or asset is never
renamed or removed without a new major version.

**Release assets** (every one but the checksums has a build-provenance attestation:
`gh attestation verify <file> -R <owner>/work-wrapped`):

| Asset | What |
|---|---|
| `workwrapped-app.zip` | What App Service runs (`WEBSITE_RUN_FROM_PACKAGE`): the server, the web app and the Teams app template. No tenant settings inside. |
| `main.json` | The full ARM template (from `infra/main.bicep`, Azure + Microsoft Graph); its `packageUrl` defaults to the same release's `workwrapped-app.zip`. |
| `portal.json` | The Azure portal ARM template (from `infra/portal.bicep`, Azure resources only) opened by the Deploy to Azure button; outputs `nextStepCommand` to register the Entra app in Cloud Shell. |
| `createUiDefinition.json` | The Deploy to Azure portal wizard. |
| `SHA256SUMS.txt` | SHA-256 checksums of the four files above (`sha256sum` format). |

**`/config.json`**, which the server builds from its app settings and the web app reads before it starts
(`RuntimeConfig` in `apps/web/src/lib/config.ts`). Ids and public addresses only, never secrets:

| Field | Sent | Meaning |
|---|---|---|
| `clientId` | when sign-in is configured | The registration the web app signs in with (`WW_WEB_CLIENT_ID`, else `WW_ENTRA_CLIENT_ID`). |
| `tenantId` | always | Sign-in authority: the organisation's tenant id, or `organizations` (the hosted service, and local development). |
| `mcpOrigin` | not hosted | This server's address, which checks export links made in Copilot. |
| `apiScope` | not hosted, with Entra sign-in | `<client id>/access_as_user`: the token the web app sends to `mcpOrigin`. |
| `hosted` | hosted | `true`: show the admin section and the operator, and leave out everything that talks to the server. |
| `operatorName` | hosted, when set | Who runs the hosted service. |
| `operatorContactUrl` | hosted, when set (`https` only) | Where to reach them. |
| `addToOrganisationUrl` | hosted, when set (`https` only) | The admin consent link (the template's `addToOrganisationUrl` output). |

## For maintainers: releasing

1. `pnpm release:prepare 1.2.0`: sets the package versions (the Teams app version comes from the server's), pins
   `infra/main.bicep` and `infra/portal.bicep` to the v1.2.0 release asset and installer, pins `deploy/install.ps1`,
   the Deploy to Azure links and the Cloud Shell commands in `README.md` and `docs/deployment.md` to v1.2.0, and
   recompiles `infra/main.json` and `infra/portal.json`.
2. Commit, then `git tag v1.2.0` and push the tag. `.github/workflows/release.yml` checks those pins, builds and
   smoke-tests the package, and publishes `workwrapped-app.zip`, `main.json`, `portal.json`, `createUiDefinition.json`
   and `SHA256SUMS.txt` with build-provenance attestations.

Keep immutable releases turned on for the repository (**Settings**, **General**, **Releases**): App Service fetches
the package from the release on every start ([where the package comes from](#where-the-apps-package-comes-from)),
and the hosted service's deploy refuses a release that isn't immutable.
