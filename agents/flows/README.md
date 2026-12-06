# WorkWrapped Power Automate flows

Logic Apps workflow definitions in the shape Power Platform solutions store them
(`Workflows/<name>-<GUID>.json`: `properties.connectionReferences` + `properties.definition`,
`schemaVersion 1.0.0.0`). Nothing has been imported; see `docs/platform-deployment.md`.

| File | Type | Trigger | Purpose |
|---|---|---|---|
| `ww-campaign-invitation-sender.json` | Cloud flow (scheduled) | Recurrence, daily 10:00 GMT Standard Time (admins can also use **Run** in the portal for an on-demand send) | Reads active campaigns, expands the target group into invitations, applies opt-outs/snoozes/reminder rules, hands each eligible invitation to the child flow (max `MaxSendsPerRun`, concurrency 5) |
| `ww-send-invitation.json` | Child flow (solution-aware, manual trigger) | Called by the sender | Posts the invitation card **as the WorkWrapped agent** and waits (14 days) for the choice; records `opened` / `snoozed` / `opted-out`; follow-up "get started" card or explanation; records `not-installed` / `failed` |
| `ww-completion-notification.json` | Cloud flow (automated) | SharePoint "When an item is created" on the WW Notifications outbox | Posts the completion card as the agent, then deletes the outbox item |
| `ww-update-invitation-preference.json` | **Agent flow** | "When an agent calls the flow" (`kind: Skills`) | Called by the agent's ManageInvitationPreferences / DeleteMyReportAndData topics: snooze, opt-out, opt-in, forget |

## Storage decision: SharePoint lists (not Dataverse)

The Dataverse connector is premium: a scheduled cloud flow using it needs a Power Automate Premium (or
Process) licence for its owner outside a Developer environment, which breaks the GBP 0 incremental goal.
SharePoint, Microsoft Teams, Office 365 Groups and Office 365 Users are standard connectors, usable under the
Power Automate rights included with Microsoft 365 (verify for Business Basic). The lists live on a restricted
site (`/sites/WorkWrapped`) that only campaign admins and the flow service account can access; employees never
need access. Schema: `sharepoint-lists.json` (column internal names match the flows and map to
`Campaign` / `Invitation` / `UserPreferences` in `packages/schema/src/ledger.ts`).

Dataverse alternative (`ww_campaign`, `ww_invitation`, `ww_invitationpreference`, `ww_notification`): same
columns with the `ww_` prefix; swap `GetItems/PatchItem/PostItem/DeleteItem` for the Dataverse
`ListRecords/UpdateRecord/CreateRecord/DeleteRecord` operations. Use it only if the organisation already
licenses premium flows.

## Identity separation

- All four flows run under the **WorkWrapped service account's** connections (connection references below).
  "Post as: Microsoft Copilot Studio agent" makes the message come from the agent, not from that account.
- Employees' delegated identities (MSAL in the web app, OBO in the MCP server) are never used by the flows,
  and the flows never read employees' mail, files or reports.
- The WW Notifications outbox is written by the WorkWrapped API with an application permission scoped to that
  one site (`Sites.Selected`), optional and off by default in `scripts/register-entra-apps.ps1`.

## Rules implemented

| Rule | Where |
|---|---|
| Opt-out (card "Do not remind me" or agent topic) is permanent until the employee opts back in | Preferences `OptOut`; sender excludes and marks open invitations `opted-out` |
| "Not now" snoozes for the campaign's `ReminderAfterDays` | Invitation `SnoozedUntil`; re-sent after expiry, counts as a reminder |
| Agent "Remind me in two weeks" snoozes all WorkWrapped invitations | Preferences `SnoozedUntil` |
| Reminders only if `RemindersEnabled`, after `ReminderAfterDays`, at most `ReminderMax` | `Filter_eligible_invitations` |
| Never more than `MaxSendsPerRun` per campaign per day | `Take_this_run_batch` |
| Completion notices can be turned off | Preferences `CompletionNotices` |
| Invitation must not imply a report exists | Card copy (agents/teams/cards/invitation.card.json) |

## Placeholders

| Placeholder / environment variable | Meaning |
|---|---|
| `ww_SharePointSiteUrl` | Site URL hosting the lists |
| `ww_CampaignsList`, `ww_InvitationsList`, `ww_PreferencesList`, `ww_NotificationsList` | List GUIDs |
| `ww_AgentBotId` | The value the Teams connector's **Agent** picker stores for the WorkWrapped agent |
| `ww_WebHost` | Web app host, e.g. `workwrapped.contoso.com` (shared with the agent topic) |
| `{{WW_SEND_INVITATION_WORKFLOW_ID}}` | Workflow id of the child flow (set when both are in the same solution) |

Connection references: `ww_sharedsharepointonline_workwrapped`, `ww_sharedteams_workwrapped`,
`ww_sharedoffice365groups_workwrapped`, `ww_sharedoffice365users_workwrapped` - created empty in the solution
and bound to the service account's connections at import.

## Unverified - confirm before import

1. **Teams connector parameter values for the agent poster.** Learn documents the UI labels
   (Post as **Microsoft Copilot Studio agent**, Post in **Chat with agent**, fields Agent / Recipient /
   Adaptive Card) but not the stored values. These definitions use `poster: "Power Virtual Agents"`,
   `location: "Chat with bot"`, `body/bot`, `body/recipient`, `body/messageBody` (the historical PVA names).
   Build one action in the designer, export the solution, and copy the exact keys/values into all three flows.
2. Whether the "If the agent is not installed" advanced option exists on *Post adaptive card and wait*; the
   child flow detects "not installed" from the error text instead.
3. `Action.Submit` buttons are used only with **Post adaptive card and wait for a response** (documented to
   return `submitActionId` = button title). Whether a Submit on a card posted with the non-wait action reaches
   the agent conversation is undocumented, so the completion card uses `Action.OpenUrl` only.
4. Teams Adaptive Card limit: Copilot Studio docs say Teams supports schema 1.5; cards are authored at 1.5.

Prerequisites (documented): the agent is published, connected to Teams, **installed for each recipient** (or
pre-installed by admin policy) and shared with them; flows are in the **same environment** as the agent; only
personal chat is supported; proactive messages don't appear in transcripts/analytics; subject to Teams
connector throttling ([advanced-proactive-message](https://learn.microsoft.com/microsoft-copilot-studio/advanced-proactive-message)).
