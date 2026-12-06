# WorkWrapped platform deployment

> **Deploying the web app, MCP server, app registrations and Teams app?** Use the one-command path in
> [deployment.md](deployment.md) (`deploy/deploy.ps1`). This page covers the rest of the Microsoft 365 / Power Platform
> assets (Copilot Studio agents, flows, SharePoint campaign lists, Cowork skill) and the manual equivalents.

Step-by-step deployment of every Microsoft 365 / Power Platform / Entra asset in this repo. Steps that need an
interactive sign-in, a purchase or an administrator's approval are marked **BLOCKER** - they can't be automated by an
agent and need a named person.

Throughout, `<tenant-id>` is your Microsoft Entra tenant id, `<web-host>` the web app's host and `<mcp-host>` the MCP
server's host (all in `deploy/out/deployment.json` after `deploy/deploy.ps1`).

## 0. Decisions to make first

| Decision | Recommendation | Why |
|---|---|---|
| Standard agent + flows environment | New **Sandbox or Production** environment *WorkWrapped* in **Europe** (BLOCKER: Power Platform admin creates it) - or the existing Developer env for development only | EU Data Boundary needs EU environments; PAYG and some admin controls only work on Production/Sandbox |
| Premium (B2) environment | Separate *WorkWrapped Premium* Sandbox, Europe | Isolates Copilot-harness spend with its own allocation |
| Campaign store | SharePoint lists on `/sites/WorkWrapped` (see `agents/flows/README.md`) | Standard connectors only - GBP 0 |
| Flow service account | Dedicated licensed account `svc-workwrapped@…` that owns all connections | Sender identity separate from employees |
| Premium provider(s) offered | Cowork (B1) and/or Copilot-harness agent (B2) - one per report | Single-premium rule |
| Credits | Capacity pack or PAYG billing plan for premium only (BLOCKER: purchase) | Tenant has no Copilot Studio capacity today (`Power_Virtual_Agents` suspended) |

## 1. Entra app registrations

1. Review `scripts/register-entra-apps.ps1` (`-WhatIf` supported).
2. **BLOCKER** - sign in: `az login --tenant <tenant-id> --allow-no-subscriptions` as an
   Application Administrator.
3. Run, for example:
   ```powershell
   ./scripts/register-entra-apps.ps1 -TenantId <tenant-id> `
     -WebHost <web-host> -McpServerUrl https://<mcp-host>/mcp -EnableCopilotChatApi
   ```
   Add `-IncludeTeamsChannels`, `-IncludeTranscripts`, `-EnableNotificationOutbox`, `-CreateSecrets` as decided.
   Client ids are written to `.env.local` (gitignored); copy `VITE_*` into `apps/web/.env.local`.
4. **BLOCKER** - a Global Administrator / Privileged Role Administrator reviews and grants admin consent using the
   URLs the script prints (needed for ChannelMessage.Read.All, People.Read.All, OnlineMeetingTranscript.Read.All,
   ExternalItem.Read.All, Sites.Selected).
5. If `-EnableNotificationOutbox`: **BLOCKER** - a SharePoint/Global admin grants the API `write` on the WorkWrapped
   site via `POST /sites/{site-id}/permissions` (printed by the script).
6. Later (step 9) re-run with `-CopilotSsoApplicationIdUri <uri> -ConnectorRedirectUri <callback>` once those
   values exist. The script is idempotent.

## 2. MCP server and web app (owned by apps/*)

Deploy the MCP server to a public HTTPS host with the `WW_*` values from `.env.local` and the web app to
`https://<web-host>/`. Confirm: Streamable HTTP at `/mcp`; tokens validated for `api://<api-app-id>` (+ the Copilot
SSO URI later); CORS allows the Copilot widget origin; `open_wrapped` serves `ui://workwrapped/player.html` as
`text/html;profile=mcp-app`. (Hosting is outside this document.)

## 3. JSON Schemas

```bash
npx tsx scripts/export-json-schema.ts
```
Writes `agents/schemas/*.schema.json` and the copy inside the Cowork skill. Re-run after any schema change.

## 4. SharePoint campaign site and lists

1. **BLOCKER** - a SharePoint admin creates the private communication/team site `/sites/WorkWrapped` with members:
   campaign admins + the flow service account only.
2. Create the four lists and columns in `agents/flows/sharepoint-lists.json` (manually or with PnP PowerShell;
   **BLOCKER**: interactive sign-in). Index the columns marked `indexed`.
3. Record the list GUIDs for the environment variables.

## 5. Power Platform solution

1. **BLOCKER** - `pac auth create --environment <env-url>` (interactive sign-in), then `pac org who` to confirm.
2. Create (in the maker portal or by importing a stub) an unmanaged solution **WorkWrapped** with publisher prefix
   `ww`, containing:
   - environment variables `ww_SharePointSiteUrl`, `ww_CampaignsList`, `ww_InvitationsList`, `ww_PreferencesList`,
     `ww_NotificationsList`, `ww_AgentBotId`, `ww_WebHost` (Text);
   - connection references `ww_sharedsharepointonline_workwrapped`, `ww_sharedteams_workwrapped`,
     `ww_sharedoffice365groups_workwrapped`, `ww_sharedoffice365users_workwrapped`.
3. **BLOCKER** - sign in as the service account and create the four connections (SharePoint, Microsoft Teams, Office
   365 Groups, Office 365 Users); bind the connection references to them.
4. **BLOCKER (Teams admin)** - make sure the *Workflows* app is allowed in Teams (required for the Teams connector
   to post).

## 6. WorkWrapped standard agent (Copilot Studio, standard harness)

1. **BLOCKER** - in Copilot Studio (target environment) add the MCP tool once to create the connector + connection,
   because the VS Code extension **cannot create connections**: Tools > Add a tool > New tool > Model Context
   Protocol; name *WorkWrapped*; URL `https://<mcp-host>/mcp`; OAuth 2.0 **Manual**: client id/secret of *WorkWrapped
   Copilot Connector*, authorization URL `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/authorize`, token and
   refresh URL `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`, scopes
   `api://<api-app-id>/access_as_user offline_access`. Copy the **callback URL** it shows and re-run the Entra script
   with `-ConnectorRedirectUri <callback>`. (Alternative: import `agents/copilot-studio/workwrapped/connector/*` as a
   custom connector with `paconn`/Power Apps, then add it as a tool.)
2. Fill placeholders in `agents/copilot-studio/workwrapped` (`{{WW_MCP_CONNECTOR_ID}}` from the created connector,
   `{{WW_PREFERENCES_FLOW_ID}}` after step 7).
3. **BLOCKER** - VS Code with the Copilot Studio extension: sign in, open the folder, **Preview changes**, then
   **Apply** (creates/updates the agent in the environment; it does not publish). Then **Get** and diff: fix any
   construct listed as unverified in the agent README (closed-list conditions, card attachments, `InvokeFlowAction`).
4. Settings check in the portal: generative orchestration on; authentication *Authenticate with Microsoft*; model at
   default; deep reasoning **off**; general knowledge off.
5. Test in the test pane (not billed), then **Publish** (portal, or `pac copilot publish` - confirm the exact
   syntax with `pac copilot help`). **BLOCKER**: maker sign-in.
6. Channels > **Teams and Microsoft 365 Copilot** > add channel. Share the agent with the *WorkWrapped Users*
   security group (licensed users only). For org-wide visibility: Availability options > Show to everyone in my org >
   **Submit for admin approval** - **BLOCKER (Teams/M365 admin approves in the admin center)**. Download the app
   `.zip` to get the manifest `id` (needed for pre-install).
7. Pre-install so proactive invitations can be delivered (the agent must be installed for each recipient):
   - **BLOCKER (Teams admin)**: Teams admin center > Teams apps > Setup policies > add the WorkWrapped app to
     *Installed apps* (optionally pin) for the target group's policy (under app-centric management use Manage apps >
     the app > install for users instead); or
   - **BLOCKER (admin consent)**: Graph `POST /users/{id}/teamwork/installedApps` with
     `teamsApp@odata.bind` = org-catalog app id (`GET /appCatalogs/teamsApps?$filter=externalId eq '<manifest id>'`),
     permission `TeamsAppInstallation.ReadWriteForUser.All` (application) - not included in the Entra script.

## 7. Power Automate flows

1. **BLOCKER (interactive)** - in the WorkWrapped solution, build one throwaway flow with the Teams action **Post card
   in a chat or channel**, *Post as* = **Microsoft Copilot Studio agent**, *Post in* = **Chat with agent**, Agent =
   WorkWrapped. Export the solution and copy the exact `poster`, `location` and agent parameter values into
   `ww-send-invitation.json` and `ww-completion-notification.json`; put the agent value in `ww_AgentBotId`.
2. Create the four flows from the definitions in `agents/flows/` - either by placing them in an exported solution
   (`Workflows/<name>-<guid>.json`), then `pac solution pack` + `pac solution import`, or via the Dataverse Web API
   (`POST /api/data/v9.2/workflows` with `category: 5`, `type: 1`, `clientdata` = the JSON). Create
   `ww-send-invitation` first, then set `{{WW_SEND_INVITATION_WORKFLOW_ID}}` in the sender. **BLOCKER**: pac/Web API
   sign-in.
3. Set environment variable values; turn the flows on (the agent flow `ww-update-invitation-preference` must be
   added to the agent: Copilot Studio > Tools > add flow, or by its id in the topics - then Apply/publish again).
4. Pilot: one campaign row (`Status = active`, `TargetGroupId` = a 2-person test group, `MaxSendsPerRun = 5`), then
   **Run** the sender manually. Check each invitation's `Status`, the card in Teams, each button's outcome, and that
   `not-installed` is recorded for someone without the app.

## 8. Adaptive Cards

No deployment. `agents/teams/cards/*.card.json` are the source; the flows embed the invitation and completion
cards and the agent topics embed progress/premium/open cards. Preview with the sample data in the Adaptive Cards
Designer (host: Microsoft Teams, schema 1.5).

## 9. Declarative agent (MCP App player in Microsoft 365 Copilot)

1. Copy `agents/declarative-agent/env/dev.env.template` to `env/.env.dev` and fill `WEB_HOST`,
   `WW_MCP_SERVER_URL`, `WW_CONTACT_EMAIL`.
2. **BLOCKER** - create the Entra SSO auth config: Teams Developer Portal > Tools > *Microsoft Entra SSO client ID
   registration* (base URL = MCP server, client id = *WorkWrapped API*, scope `access_as_user`), or let Agents
   Toolkit create it (Add Action > Start with an MCP Server > Microsoft Entra SSO). Put the id in
   `WW_MCP_AUTH_CONFIG_ID`, then re-run the Entra script with `-CopilotSsoApplicationIdUri <Application ID URI>`
   (adds identifier URI, `oAuthConsentRedirect`, pre-authorises `ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b`) and add the
   URI to the MCP server's `WW_ENTRA_AUDIENCES`.
3. **BLOCKER** - `atk provision --env dev` (Microsoft 365 sign-in; the account needs *Custom App Upload Enabled* and
   *Copilot Access Enabled*). Test at https://m365.cloud.microsoft/chat > the agent > "Open my Wrapped".
4. **BLOCKER (admin approval)** - `atk publish --env dev` submits to the org catalog; a Teams/Microsoft 365 admin
   approves and assigns it to the *WorkWrapped Users* group (Microsoft 365 admin center > Agents).

## 10. Cowork skill (Version B1)

1. **BLOCKER (admin + purchase)** - make Copilot Credits available (capacity pack or PAYG) and create a Microsoft 365
   admin center > Copilot > Cost Management > **spending policy** that selects **Cowork** for the *WorkWrapped
   Premium Users* group (per-user limit ~650 credits/month). The spending policy is what grants Cowork access.
2. Package: zip the *contents* of `agents/cowork/workwrapped-research/` so `SKILL.md` is at the archive root
   (plus `references/`): e.g. `Compress-Archive -Path agents/cowork/workwrapped-research/* -DestinationPath workwrapped-research.zip`.
3. **BLOCKER (user sign-in)** - in Cowork: Plugins > Add > **Upload** > the `.zip` (or place the folder in OneDrive
   `/Documents/Cowork/skills/workwrapped-research/`). Check the Skill Report.
4. Share: Plugins > the skill > Share > *Specific users in your organization* > Publish. Organisation-wide sharing
   needs **admin approval (BLOCKER)**.
5. Test with a synthetic handoff file; confirm the output `workwrapped-patch-{reportId}.json` validates
   (`IntelligencePatch.safeParse`) and run `/cost`.

## 11. WorkWrapped Premium agent (Version B2, Microsoft Copilot harness)

1. **BLOCKER (Power Platform admin)** - create the *WorkWrapped Premium* environment; Licensing > Copilot Studio >
   Manage Copilot Credits: allocate credits, clear *Draw from the available capacity in my tenant*; no PAYG unless
   approved. (Making/testing on this harness consumes credits.)
2. **BLOCKER (maker sign-in)** - create the agent with the Microsoft Copilot harness; paste
   `agents/copilot-studio/workwrapped-premium/instructions.md`; Build > Skills > Upload each `skills/<name>` (zip or
   SKILL.md); Tools > Work IQ: sources Outlook mail, Teams, Calendar, OneDrive, SharePoint, People, **write operations
   off**; Tools > MCP: WorkWrapped server (OAuth manual, as step 6.1); choose the smallest adequate GPT model; no
   triggers, connected agents, computer use or knowledge.
3. **BLOCKER (Power Platform admin)** - Manage Agents > WorkWrapped Premium > Set limit + **Stop usage**.
4. Publish to the **Microsoft Copilot** channel; share with *WorkWrapped Premium Users* only.

## 12. Verification checklist

- [ ] PPAC consumption shows **0 billed** credits for the standard agent with a licensed user in Teams and
      Microsoft 365 Copilot (non-billed credits present).
- [ ] Zero-allocation standard environment does not block licensed users (open risk in `docs/costs.md`).
- [ ] Invitation card arrives from the agent; all four buttons record the right status; opt-out prevents reminders.
- [ ] `open_wrapped` renders the player in Microsoft 365 Copilot (declarative agent) and the link fallback appears in
      Teams.
- [ ] A second premium request for the same report is refused by the agent topic and by the MCP server.
- [ ] Cowork `/cost` and PPAC premium consumption are recorded as `CostRecord`s; update `docs/costs.md`.
