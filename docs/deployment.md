# Deploying WorkWrapped in your organisation

WorkWrapped is a private, personal "year in review" for Microsoft 365. You deploy it into **your own** Azure
subscription and Microsoft 365 tenant, then share it with staff. Each employee generates their own Wrapped, in their
own browser, from data they can already see. Nobody else, including you as the administrator, can see it unless the
employee chooses to share it.

This guide is for the IT administrator doing the deployment. Expect about 15 minutes, plus waiting for admin consent
and Teams app approval.

- [What gets deployed](#what-gets-deployed)
- [What it costs](#what-it-costs)
- [Roles you need](#roles-you-need)
- [Permissions WorkWrapped asks for](#permissions-workwrapped-asks-for)
- [Option A: Azure Cloud Shell (recommended)](#option-a-azure-cloud-shell-recommended)
- [Option B: your own machine](#option-b-your-own-machine)
- [Option C: GitHub Actions from a fork](#option-c-github-actions-from-a-fork)
- [Option D: "Deploy to Azure" button and manual set-up](#option-d-deploy-to-azure-button-and-manual-set-up)
- [After deploying: admin consent](#after-deploying-admin-consent)
- [Rolling out to staff](#rolling-out-to-staff)
- [Microsoft 365 Copilot agent (optional)](#microsoft-365-copilot-agent-optional)
- [Security model](#security-model)
- [Updating](#updating)
- [Uninstalling](#uninstalling)
- [Troubleshooting](#troubleshooting)
- [Reference: deploy.ps1 parameters](#reference-deployps1-parameters)

## What gets deployed

```mermaid
flowchart LR
  subgraph device["Employee's browser or Teams tab"]
    app["WorkWrapped web app<br/>(runs on the device)"]
  end
  subgraph azure["Your Azure subscription: one resource group"]
    swa["Static Web App (Free)<br/>static files + config.json"]
    mcp["App Service: MCP server<br/>Node 24, stateless"]
  end
  subgraph m365["Your Microsoft 365 tenant"]
    entra["Microsoft Entra ID<br/>WorkWrapped Web + WorkWrapped API"]
    graph["Microsoft Graph<br/>mail, calendar, chats, files, tasks"]
    onedrive[("Employee's own OneDrive<br/>/WorkWrapped")]
    copilot["Microsoft 365 Copilot<br/>(optional agent)"]
  end
  swa -- "downloads the app" --> app
  app -- "signs in as the employee" --> entra
  app -- "reads the employee's own data (delegated)" --> graph
  app -- "saves the report" --> onedrive
  copilot -- "employee's token (Entra SSO)" --> mcp
  mcp -- "on-behalf-of the employee" --> onedrive
```

| Piece | Azure / Microsoft 365 object | Notes |
|---|---|---|
| Web app | Static Web App `<name>-web`, **Free** plan | Static files only. A `config.json` written at deploy time points the app at your tenant. Served globally; the resource itself lives in one of the Free-plan regions (West Europe, East US 2, Central US, West US 2, East Asia). |
| MCP server | App Service plan `asp-<name>` (Linux, **F1** by default) and web app `<name>-mcp-<suffix>` | Lets Microsoft 365 Copilot (and optionally Copilot Studio) show an employee their Wrapped. Stateless: it opens the employee's report from their OneDrive with their own token. HTTPS only, TLS 1.2+, FTP and basic-auth publishing disabled. |
| App registrations | **WorkWrapped Web** (single-page app) and **WorkWrapped API** (the MCP server) | Single-tenant. Delegated permissions only (see below). A third, **WorkWrapped Copilot Connector**, is created only for Copilot Studio. |
| Teams / Microsoft 365 app | `deploy/out/workwrapped-teams-app.zip` | A "My Wrapped" personal tab, and optionally the WorkWrapped agent for Microsoft 365 Copilot. You upload it; nothing is published automatically. |

Nothing in Azure stores employee data. There is no database, no storage account and no AI service.

## What it costs

| Resource | Default | Cost |
|---|---|---|
| Static Web App | Free | No charge (100 GB bandwidth a month, 250 MB app size; no SLA). |
| App Service plan | F1 (Free) | No charge. Limits: 60 CPU minutes a day, no "always on" (the first request after idle is slow, up to a minute), shared infrastructure, no SLA, and a small per-region quota of free plans per subscription. |
| App Service plan | B1 (Basic) | Small fixed monthly charge (see [App Service pricing](https://azure.microsoft.com/pricing/details/app-service/linux/)). Always on, dedicated instance. |
| App registrations, Teams app | - | No charge. |
| Microsoft 365 Copilot agent | - | Included for users with a Microsoft 365 Copilot licence. Other users would be metered; see [costs](costs.md). |

**F1 or B1?** F1 is right for evaluation and pilots. Choose `-Sku B1` for an organisation-wide rollout, if
people use WorkWrapped through Copilot a lot (F1's daily CPU quota stops the MCP server for the rest of the day when
it runs out), or if you need an SLA. You can change later by re-running with a different `-Sku`. The web app itself
never needs more than the Free plan. S1 and P0v3 are allowed but rarely needed.

## Roles you need

| Task | Who | Role |
|---|---|---|
| Run the deployment (Azure part) | You | **Contributor** on the subscription, or on an existing resource group (then pass `-ResourceGroup`) |
| Create/update the app registrations | You | **Application Administrator** or **Cloud Application Administrator**. If your tenant lets users register applications, any user can create them (and becomes their owner). |
| Grant admin consent | You or an identity admin | **Cloud Application Administrator** or **Application Administrator** for WorkWrapped's delegated permissions. **Privileged Role Administrator** (or Global Administrator) only if you enable the notification outbox (`Sites.Selected`, an application permission). |
| Upload the Teams app and assign it | Teams admin | **Teams Administrator** (or Global Administrator) |
| Copilot agent's Entra SSO registration | Anyone with Teams Developer Portal access | - (admin approval happens when the app is uploaded) |
| Copilot Studio agent (optional) | Maker | Environment Maker or System Customizer in the Power Platform environment |

The script checks what it can at the start and tells you if something is missing.

## Permissions WorkWrapped asks for

All Microsoft Graph permissions are **delegated**: WorkWrapped can only ever act as the signed-in employee and only see
what that employee can already see. There are no application permissions unless you opt into the notification
outbox.

**Admin consent is needed in practice.** Microsoft's default user-consent policy doesn't let users consent to mail,
calendar, chat, files, sites, tasks or mailbox-settings permissions themselves, so without admin consent staff see
"Need admin approval". The "Admin only" column shows permissions that always need an administrator.

### WorkWrapped Web (the app employees use)

| Permission | Why WorkWrapped needs it | Admin only |
|---|---|---|
| `User.Read`, `openid`, `profile`, `offline_access` | Sign in, show the employee's name, stay signed in | No |
| `MailboxSettings.Read` | Time zone and working hours, so "after hours" and dates are right | No |
| `Mail.ReadBasic` | Count emails and see who the employee works with (subject, sender, recipients, dates; no bodies) | No |
| `Mail.Read` | Graph's short preview (up to 255 characters) when the employee chooses "metadata and short previews". Left out with `-MetadataOnly`. Bodies and attachments are never downloaded. | No |
| `Calendars.Read` | Meeting time, recurring series, meeting circles | No |
| `Chat.Read` | 1:1 and group chats the employee is in: who and when | No |
| `Files.Read.All`, `Sites.Read.All` | Find documents the employee created or edited (search), across OneDrive and SharePoint sites they can access | No |
| `Files.ReadWrite` | Save the report to the employee's own OneDrive folder `/WorkWrapped` | No |
| `Tasks.Read` | Planner and To Do tasks the employee completed | No |
| `access_as_user` on WorkWrapped API | Check an export link the employee created in Copilot | No (pre-authorised) |
| `ChannelMessage.Read.All` | **Optional** (`-IncludeTeamsChannels`): channel posts the employee wrote | **Yes** |
| `OnlineMeetingTranscript.Read.All` | **Optional** (`-IncludeTranscripts`): confirm decisions from transcripts of the employee's meetings; off by default for each employee too | **Yes** |
| `People.Read.All`, `ExternalItem.Read.All` (+ the two above) | **Optional** (`-EnableCopilotChatApi`): required together by the Microsoft 365 Copilot Chat API, used only for employees with a Copilot licence | **Yes** |

### WorkWrapped API (the MCP server)

| Permission | Why | Admin only |
|---|---|---|
| Exposes `access_as_user` | The scope Copilot, the web app and Copilot Studio request to call the MCP server as the employee | - |
| `User.Read`, `offline_access` | On-behalf-of sign-in | No |
| `Files.ReadWrite` | Open the employee's report in their OneDrive when they ask Copilot about it, and save their edits | No |
| `Sites.Selected` (application) | **Optional** (`-EnableNotificationOutbox`): write to one SharePoint list only, after a separate per-site grant | **Yes** |

The **WorkWrapped Copilot Connector** (Copilot Studio only) requests `access_as_user`, `openid` and `offline_access`.

## Option A: Azure Cloud Shell (recommended)

Cloud Shell already has everything (PowerShell 7, Azure CLI, Node.js, git) and signs you in as yourself, which is
what Microsoft Entra expects for registering apps.

1. Go to [shell.azure.com](https://shell.azure.com) (or the `>_` icon in the Azure portal), signed in with an account
   in the tenant you're deploying to. Choose **PowerShell**.
2. Run:

   ```powershell
   git clone https://github.com/ogradyliam5/workwrapped.git
   cd workwrapped
   ./deploy/deploy.ps1 -WhatIf     # optional: shows the plan, changes nothing
   ./deploy/deploy.ps1
   ```

3. Pick a subscription if asked, check the plan, answer `y`. The script then creates the Azure resources, registers
   the apps, downloads the latest release, deploys both parts, checks they're healthy and builds the Teams app.
4. Download the Teams app package from Cloud Shell (**Manage files > Download**,
   path `workwrapped/deploy/out/workwrapped-teams-app.zip`).
5. Continue with [admin consent](#after-deploying-admin-consent).

Common options:

```powershell
./deploy/deploy.ps1 -Location uksouth -Sku B1 -PublisherName "Contoso"
./deploy/deploy.ps1 -IncludeTeamsChannels -IncludeTranscripts          # optional sources (admin consent)
./deploy/deploy.ps1 -MetadataOnly                                      # no mail previews at all
./deploy/deploy.ps1 -Name ww-pilot                                     # a second, separate instance
```

If your tenant has several subscriptions in Cloud Shell, pass `-SubscriptionId <id>`. The resource group defaults to
`rg-<name>` (`rg-workwrapped`).

## Option B: your own machine

You need PowerShell 7.2+, Azure CLI 2.60+, Node.js 22+ and git (plus pnpm for `-BuildLocally`).

```powershell
az login --tenant <your-tenant-id>
git clone https://github.com/ogradyliam5/workwrapped.git
cd workwrapped
./deploy/deploy.ps1 -WhatIf
./deploy/deploy.ps1
```

To deploy code you built yourself instead of the release: `./deploy/deploy.ps1 -BuildLocally`. To deploy release
files you downloaded: `./deploy/deploy.ps1 -ArtifactsPath <folder with workwrapped-web.zip and workwrapped-mcp.zip>`
(checked against `SHA256SUMS.txt` when present). Release zips also carry a GitHub build-provenance attestation:
`gh attestation verify workwrapped-web.zip -R ogradyliam5/workwrapped`.

## Option C: GitHub Actions from a fork

Use this to keep your deployment in step with your fork. The workflow (`.github/workflows/deploy.yml`) is started by
hand and signs in to Azure with OpenID Connect, so no Azure secret is stored in GitHub.

1. Deploy once with Option A or B: that registers the apps with a person's identity.
2. Create an identity for the workflow and trust your repository:

   ```powershell
   $repo = "<owner>/<repo>"
   $app  = az ad app create --display-name "WorkWrapped deploy (GitHub)" --query appId -o tsv
   az ad sp create --id $app | Out-Null
   @{
     name = "github-production"; issuer = "https://token.actions.githubusercontent.com"
     subject = "repo:${repo}:environment:production"; audiences = @("api://AzureADTokenExchange")
   } | ConvertTo-Json | Set-Content federated-credential.json
   az ad app federated-credential create --id $app --parameters "@federated-credential.json"
   az role assignment create --assignee $app --role Contributor `
     --scope /subscriptions/<subscription-id>/resourceGroups/rg-workwrapped
   ```

3. In the repository: **Settings > Environments > New environment** `production` (add required reviewers if you
   want an approval step), then add these environment **variables**:

   | Variable | Value |
   |---|---|
   | `AZURE_CLIENT_ID` | the `$app` id above |
   | `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` | your tenant and subscription |
   | `WW_WEB_CLIENT_ID`, `WW_API_CLIENT_ID` | from `deploy/out/deployment.json` (`entra.webClientId`, `entra.apiClientId`) |
   | `AZURE_RESOURCE_GROUP` (optional) | if not `rg-<name>` |
   | `WW_PUBLISHER_NAME` (optional) | your organisation's name for the Teams app |

   Secret `WW_OBO_CLIENT_SECRET` is only needed if the MCP server has no OBO secret yet; the script keeps the existing
   one on every run.
4. **Actions > Deploy to Azure > Run workflow.** The deployment summary and the Teams app package are attached to the
   run.

The workflow doesn't touch the app registrations unless you tick **manage_entra**. That needs Microsoft Graph
application permissions `Application.ReadWrite.OwnedBy` and `Application.Read.All` for the workflow identity
(admin consent), and the identity must own the WorkWrapped app registrations. Most organisations keep app
registration as a manual, human step.

## Option D: "Deploy to Azure" button and manual set-up

[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2Fogradyliam5%2Fworkwrapped%2Fmain%2Finfra%2Fmain.json)

The button creates the Azure resources only (`infra/main.json`, compiled from `infra/main.bicep`). An ARM template
can't register Microsoft Entra apps with your identity or upload the code, so everything else is manual. Use it if
you can't run scripts at all; otherwise use Option A.

1. Deploy the template. Note the outputs `webHostName` and `mcpHostName`.
2. Register the apps: in Cloud Shell, `./scripts/register-entra-apps.ps1 -TenantId <tenant> -WebHost <webHostName>
   -McpServerUrl https://<mcpHostName>/mcp -CreateSecrets` (writes ids and the secret to `.env.local`; delete it
   afterwards), or create them in the Entra admin center following the tables above (SPA redirect URIs
   `https://<web host>/redirect.html` and `brk-multihub://<web host>`).
3. Redeploy the template (resource group > Deployments > Redeploy) with `apiClientId`, `webClientId` and
   `oboClientSecret`.
4. Web app: download `workwrapped-web.zip` from the latest release, unzip, add `config.json`
   (`{"clientId": "<web client id>", "tenantId": "<tenant id>", "mcpOrigin": "https://<mcp host>", "apiScope":
   "api://<api client id>/access_as_user", "enableCopilotApis": false}`), add the MCP origin to `connect-src` in
   `staticwebapp.config.json`, then `npx @azure/static-web-apps-cli@2 deploy <folder> --env production
   --deployment-token <token from the portal>`.
5. MCP server: `az webapp deploy -g <rg> -n <mcp app> --src-path workwrapped-mcp.zip --type zip`.
6. Teams app: extract `workwrapped-teams-app-template.zip` and run `./New-TeamsAppPackage.ps1 -WebHost <web host>
   -WebClientId <web client id>`.

## After deploying: admin consent

The script ends with two (or three) admin-consent links. An administrator with the right role (see
[Roles](#roles-you-need)) opens each one, reviews the permissions and accepts. You can also do it in the Entra admin
center: **App registrations > WorkWrapped Web > API permissions > Grant admin consent**, and the same for
WorkWrapped API.

Then try it yourself: open the web app URL, sign in, and generate your own Wrapped.

To limit WorkWrapped to a pilot group, open **Enterprise applications > WorkWrapped Web > Properties**, set
**Assignment required** to **Yes**, and add the group under **Users and groups**.

## Rolling out to staff

**The simplest way:** share the web app URL (it's in `deploy/out/deployment.json` as `web.origin`). It works in any
modern browser.

**In Teams (and Outlook / the Microsoft 365 app):**

1. Teams admin center > **Teams apps > Manage apps > Upload new app** (or **Actions > Upload new app**) and choose
   `workwrapped-teams-app.zip`. It takes a few hours to appear in your org's app store.
2. Decide who gets it. With permission policies: **Teams apps > Permission policies**. With app-centric management:
   **Manage apps > WorkWrapped > Users and groups**.
3. Install and pin it: **Teams apps > Setup policies** > your policy (or Global) > **Installed apps > Add apps** and
   **Pinned apps > Add apps** > WorkWrapped. Assign the policy to your pilot group. Staff then see **My Wrapped** in
   Teams without doing anything.

Inside Teams, WorkWrapped signs people in with Nested App Authentication (the `brk-multihub://<web host>` redirect URI
the script registers). Updating: re-run the script and upload the new package from the app's page (**Upload file**);
the script raises the package version whenever the package changes.

Tips for the announcement: say what it is (a personal, private year in review), that it runs under each person's own
sign-in, that the report stays in their own OneDrive, and that nobody, including IT and managers, can see it.

## Microsoft 365 Copilot agent (optional)

The same app package can also contain the **WorkWrapped agent for Microsoft 365 Copilot**, which shows the
interactive Wrapped inside Copilot (MCP Apps). It needs a Microsoft Entra SSO registration that only the Teams
Developer Portal can create:

1. [Teams Developer Portal](https://dev.teams.microsoft.com/tools) > **Tools > Microsoft Entra SSO client ID
   registration > New client registration**:
   - **Base URL**: the MCP server URL from the script's output (`https://<mcp host>/mcp`)
   - **Restrict usage by org**: your organisation; **Restrict usage by app**: *Any Teams app* for now, then the Teams app
     id from `deployment.json` (`teamsApp.id`)
   - **Client ID**: WorkWrapped API's client id; **Scope**: `api://<api client id>/access_as_user`
2. Save, then copy the **Microsoft Entra SSO registration ID** and the **Application ID URI**.
3. Re-run:

   ```powershell
   ./deploy/deploy.ps1 -McpAuthConfigId <registration id> -CopilotSsoApplicationIdUri <application id uri>
   ```

   This adds the Application ID URI and Copilot's consent redirect to WorkWrapped API, pre-authorises Microsoft's
   Enterprise token store, tells the MCP server to accept those tokens, and rebuilds the package with the agent.
4. Upload the new package version. In the Microsoft 365 admin center, check **Agents** (or **Settings > Integrated
   apps**) so the agent is available to the right users.

Agents are included for users with a Microsoft 365 Copilot licence. The optional Copilot Studio agent
(`-IncludeCopilotStudio`, needs the Power Platform CLI signed in with `pac auth create`) is covered in
[platform-deployment.md](platform-deployment.md).

## Security model

- **Delegated only.** Every call to Microsoft Graph is made as the signed-in employee, with their token, and can only
  return what they can already see. WorkWrapped has no tenant-wide access and no way to read anyone else's data, and
  there is no administrator view or bulk export.
- **Data stays with the employee.** The Wrapped is generated in the employee's browser. Raw mail, chat and calendar
  data is analysed on the device and discarded; the report is kept in the browser and in the employee's own OneDrive
  (`/WorkWrapped`). Mail bodies and attachments are never downloaded. Neither Azure resource stores user data.
- **MCP server.** Accepts only Microsoft Entra access tokens from your tenant for WorkWrapped API with the
  `access_as_user` scope, from the WorkWrapped clients it knows (web app, Copilot's token store, the Copilot Studio
  connector). App-only tokens are rejected. It opens the caller's own report via the on-behalf-of flow. CORS allows
  only the web app and Copilot's widget origin; it also validates the Host header. HTTPS only, TLS 1.2+, no FTP, no
  basic-auth publishing. Anonymous requests get `401`.
- **Secrets.** One client secret (WorkWrapped API's, for on-behalf-of) and one random signing key for 15-minute export
  links. Both go straight into App Service settings; the script never prints them or writes them to disk, and
  `deployment.json` contains no secrets. The OBO secret expires after a year: re-run with `-RotateOboSecret` before
  then (the summary shows the date), then delete the old secret in the Entra admin center.
- **Web app.** Static files with a strict Content Security Policy (scripts only from itself; network calls only to
  Microsoft Graph, Microsoft sign-in, SharePoint/OneDrive and your MCP server), and it can only be framed by Teams,
  Outlook and Microsoft 365.
- **Hardening options.** Assignment required + Conditional Access on the WorkWrapped Web enterprise app; B1 or higher
  with Azure Front Door/WAF in front of the MCP server; Key Vault references for the OBO secret.

## Updating

Re-run the same command. It's idempotent: it converges the Azure resources, the app registrations and the MCP
server's settings, keeps the existing OBO secret and link key, deploys the latest release (or `-ReleaseTag v1.2.0`),
and rebuilds the Teams package (with a higher version only if it changed). Use the same options as before, or the
missing ones are switched off (for example leaving out `-IncludeTeamsChannels` removes that permission).

## Uninstalling

1. Teams admin center > **Manage apps** > WorkWrapped > **Delete**, and remove it from setup policies.
2. Azure: `az group delete -n rg-workwrapped` (or your resource group).
3. App registrations: `az ad app delete --id <web client id>`, then the API and, if created, the Copilot Connector.
   This also removes their consent grants. Ids are in `deploy/out/deployment.json`.
4. Copilot agent: delete the Entra SSO registration in the Teams Developer Portal. Copilot Studio:
   `pac copilot delete --bot ww_WorkWrapped`.
5. Employees' reports are files in their own OneDrive (`/WorkWrapped`); they can delete them (the app also has
   "Delete my data"). WorkWrapped never kept a central copy.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Sign-in popup opens and closes, or loops back to the start | The redirect URI isn't registered for the host the app is served from. Re-run the script (it registers `https://<host>/redirect.html`); for a custom domain pass `-WebCustomHost`. Also check pop-ups aren't blocked. |
| `AADSTS50011` (redirect URI mismatch) | Same as above. Check with `az ad app show --id <web client id> --query spa.redirectUris`. |
| "Need admin approval", `AADSTS65001`, `AADSTS90094` | Admin consent hasn't been granted (or was granted before you added a source). Open the consent links again. |
| `AADSTS700016` (application not found in the directory) | The app is pointed at another tenant or a deleted app. Check `https://<web host>/config.json` shows your tenant and client id; re-run the script. |
| `AADSTS50105` (not assigned) | Assignment required is on and the user isn't in an assigned group. |
| 403 from Graph search, chats or channels | Missing consent for that permission (Files.Read.All/Sites.Read.All for files, Chat.Read for chats, ChannelMessage.Read.All for channels), or the source isn't available to that user (for example no Teams licence, or an on-premises mailbox). The app shows the source as unavailable and carries on. |
| Copilot Chat API errors | Needs `-EnableCopilotChatApi`, admin consent for all seven of its permissions, and a Microsoft 365 Copilot licence for the user. Other users get the analytics-only Wrapped. |
| Export page says it can't verify the link | The MCP server is unreachable or the CSP doesn't allow it. Re-run the script (it adds the MCP origin to `connect-src`); check `https://<mcp host>/healthz`. |
| Static Web App returns 404 for `/config.json` or the site | The upload didn't finish. Re-run; look for errors from the Static Web Apps CLI. Deep links (`#/...`) don't need server routes. |
| `config.json` seems stale after an update | It's served `Cache-Control: no-store`; hard-refresh. In Teams, sign out and in or clear the Teams cache. |
| MCP server health check fails or `/healthz` returns 403 "site stopped" | F1 cold start (wait a few minutes and re-run) or the daily CPU quota is used up: move to `-Sku B1`. Logs: `az webapp log tail -g <rg> -n <mcp app>`. |
| Deployment fails creating the App Service plan with `SubscriptionIsOverQuotaForSku` ("Current Limit (F1 App Service instances): 0") | The subscription has no free-plan quota in that region; new and free subscriptions often have none outside one or two regions. Use another `-Location` (the script names a few), or `-Sku B1`, or request quota at [aka.ms/azure-quota](https://aka.ms/azure-quota) (Provider: App Service). The failed attempt leaves only the empty resource group, so you can re-run straight away. |
| Copilot says it can't sign in or keeps asking for consent | Re-run with both `-McpAuthConfigId` and `-CopilotSsoApplicationIdUri`; check the registration's Base URL is exactly the MCP URL ending in `/mcp`. |
| Teams tab is blank | Check the app package's host matches the web app (re-run and re-upload), and that custom apps are allowed (Org-wide app settings). |
| Release download fails | The repository is private or rate-limited: `gh auth login`, or set `GH_TOKEN`, or use `-BuildLocally` / `-ArtifactsPath`. |

Still stuck? Open a [deployment help request](https://github.com/ogradyliam5/workwrapped/issues/new?template=deployment_help.yml)
with `deploy/out/deployment.json` (it has no secrets, but remove anything you consider sensitive).

## Reference: deploy.ps1 parameters

| Parameter | Default | Purpose |
|---|---|---|
| `-Name` | `workwrapped` | Prefix for resource names; any other value also suffixes the app registration names, so several instances can share a tenant |
| `-ResourceGroup` | `rg-<Name>` | Created if missing |
| `-Location` | `westeurope` | Region for the MCP server |
| `-StaticWebAppLocation` | nearest Free-plan region | `westeurope`, `eastus2`, `centralus`, `westus2`, `eastasia` |
| `-Sku` | `F1` | `F1`, `B1`, `S1`, `P0v3` |
| `-SubscriptionId`, `-TenantId` | current `az` context | |
| `-McpAppName`, `-StaticWebAppName`, `-PlanName` | derived | Adopt existing resources |
| `-WebCustomHost` | | A custom domain you've added to the Static Web App |
| `-IncludeTeamsChannels`, `-IncludeTranscripts`, `-MetadataOnly`, `-EnableCopilotChatApi`, `-UseAppFolder`, `-EnableNotificationOutbox` | off | Data sources and permissions (see above) |
| `-McpAuthConfigId`, `-CopilotSsoApplicationIdUri` | | Add the Microsoft 365 Copilot agent |
| `-SkipEntraRegistration` with `-WebClientId`, `-ApiClientId` | | Don't touch app registrations (CI) |
| `-RotateOboSecret` | | Create a new OBO secret |
| `-ReleaseTag`, `-Repository` | `latest`, `ogradyliam5/workwrapped` | Which release to deploy |
| `-ArtifactsPath` / `-BuildLocally` | | Local zips / build from the clone |
| `-PublisherName`, `-TeamsAppId`, `-TeamsAppVersion`, `-PrivacyUrl`, `-TermsOfUseUrl`, `-ContactEmail` | | Teams app package details. Point the privacy and terms links at your own policies. |
| `-IncludeCopilotStudio`, `-PowerPlatformEnvironment`, `-CopilotStudioSchemaName`, `-PreferencesFlowId` | | Push the Copilot Studio agent with `pac` |
| `-WhatIf` | | Show what would happen; change nothing |
| `-Yes` | | Don't ask for confirmation |
| `-SkipHealthCheck`, `-OutDir` | | |
