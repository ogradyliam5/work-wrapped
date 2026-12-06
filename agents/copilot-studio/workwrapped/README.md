# WorkWrapped - Copilot Studio agent (standard harness, Version A)

Source for the **WorkWrapped** agent in the layout used by the Copilot Studio extension for VS Code
(Clone / Preview / Get / Apply). It is the licence-included conversational front door: invitations,
generation, exploration, review, export and deletion. It runs on the **standard harness** because
(a) usage by Microsoft 365 Copilot-licensed users in Microsoft 365 channels is not charged and
(b) proactive Teams messages are supported only for standard-harness agents
([advanced-proactive-message](https://learn.microsoft.com/microsoft-copilot-studio/advanced-proactive-message)).

The files are tenant-neutral: deployment-specific values are placeholders (below). `deploy/deploy.ps1 -IncludeCopilotStudio`
fills them into a copy under `deploy/out/copilot-studio/` and pushes it with `pac copilot` (clone or init, push, publish) -
see `docs/deployment.md`. Manual steps and blockers: `docs/platform-deployment.md`.

## Layout

| Path | Kind | Notes |
|---|---|---|
| `agent.mcs.yml` | `GptComponentMetadata` | Name, description, instructions (< 8,000 chars), conversation starters. Model left at the environment default; no premium model, no deep reasoning (keeps licensed usage at no charge). |
| `settings.mcs.yml` | bot settings | `GenerativeActionsEnabled: true` (generative orchestration), `authenticationMode: Integrated` (Entra end-user sign-in, "Authenticate with Microsoft"), `authenticationTrigger: Always`, general knowledge and file analysis off, content moderation High. |
| `connectionreferences.mcs.yml` | connection references | `ww_WorkWrappedMcp` -> the WorkWrapped MCP custom connector. `{{WW_MCP_CONNECTOR_ID}}` is filled in after the connector exists. |
| `actions/WorkWrappedMcp.mcs.yml` | `TaskDialog` | MCP tool: `InvokeExternalAgentTaskAction` + `ModelContextProtocolMetadata`, operation `InvokeMCP`, connection mode `Invoker` (each employee signs in with their own account). |
| `connector/apiDefinition.swagger.yaml`, `connector/apiProperties.json` | custom connector | Swagger 2.0 with `x-ms-agentic-protocol: mcp-streamable-1.0` at `POST /mcp` and Entra (`aad`) OAuth. Placeholders: `{{WW_MCP_HOST}}`, `{{WW_CONNECTOR_CLIENT_ID}}`, `{{WW_API_CLIENT_ID}}`, `{{WW_TENANT_ID}}`. |
| `topics/*.mcs.yml` | `AdaptiveDialog` | 15 topics (below). |
| `child-agents/` | specs | Optional child agents and the single-vs-child benchmark plan. |

### Topics

| Topic | Purpose | Tool(s) the orchestrator calls around it |
|---|---|---|
| ConversationStart | Greeting on install / first message | - |
| WelcomeAndDiscover | What it is, privacy, three versions | - |
| ChooseReportingPeriod | Calendar year / last 12 months / custom; outputs PeriodKind/Start/End/Label | - |
| ChooseSourcesAndPrivacy | Sources + snippets vs metadata-only; outputs Sources, ContentAccess | - |
| GenerateAnalyticsOnly | Confirm Version 0 run; outputs Confirmed, Mode=`analytics` | `generate_wrapped` |
| GenerateLicenceOnly | Confirm Version A run; outputs Confirmed, Mode=`standard` | `generate_wrapped` |
| CheckProgress | Progress card | `get_wrapped_status` |
| OpenMyWrapped | Open button / deep link `https://YOUR-WEB-HOST/#/wrapped/<reportId>` | `open_wrapped` |
| ReviewEvidence | Keep / edit / hide / reject a highlight | `get_achievement_evidence`, `save_user_review` |
| ExploreProjectsAndAchievements | Choose a focus | `get_wrapped_report`, `get_project_details`, `get_wrapped_scene` |
| CompareVersions | Analytics vs licence-only vs premium | `get_wrapped_status` |
| RequestPremiumResearch | Cost disclosure + explicit confirmation + ONE provider | `get_wrapped_status`, `generate_wrapped` (premium mode) |
| ExportShareHighlights | Share-safe export with confirmation | `request_report_export` |
| DeleteMyReportAndData | Scope + explicit confirmation | `delete_my_data` (+ agent flow `forget`) |
| ManageInvitationPreferences | Snooze / opt-out / opt-in | agent flow `ww-update-invitation-preference`, `update_report_preferences` |

## How topics and MCP tools fit together

MCP tools are available to **generative orchestration**, not as topic nodes (no documented topic node calls
an individual MCP tool). So topics are designed as orchestration building blocks:

- *Collector* topics (period, sources) declare `outputType` values.
- *Action* topics declare `inputs` (`AutomaticTaskInput`) + `inputType`, do the deterministic part
  (explanations, cost disclosure, confirmation) and return outputs such as `Confirmed`, `Mode`, `Provider`.
- Each topic's `modelDescription` tells the orchestrator which WorkWrapped tool to call next and with which
  outputs. The agent instructions repeat the hard rules (premium only through its topic, delete only through
  its topic, one premium provider per report).

The MCP server must enforce the same rules server-side (a second premium request or a delete without
`confirm: true` must be rejected) - the topic flow is a UX safeguard, not the security boundary.

## Assumed MCP tool contract (owned by apps/mcp-server)

The topics pass these arguments; align with the MCP server owner before applying:

| Tool | Arguments used here | Result fields used here |
|---|---|---|
| `get_wrapped_status` | - | `hasReport`, `reportId`, `status`, `percent`, `message`, `mode`, `providersApplied[]`, `researchCandidates`, `webUrl` |
| `generate_wrapped` | `mode` (`analytics` \| `standard` \| `premium-cowork` \| `premium-harness`), `period {kind,start,end,label}`, `sources[]`, `contentAccess`, `maxCredits` (premium only) | `runId`, `webUrl` (browser link to run/continue generation, or the Cowork handoff instructions) |
| `open_wrapped` | `reportId?`, `scene?` | MCP App `ui://workwrapped/player.html` + `webUrl` |
| `save_user_review` | `eventId`, `decision` (`accepted`/`edited`/`hidden`/`rejected`), `editedText?` | `version` |
| `request_report_export` | `format` (`share-bundle` \| `highlights-card` \| `portable-html`) | `url` / card |
| `delete_my_data` | `scope` (`report` \| `all`), `confirm: true` | deleted items |
| `update_report_preferences` | `invitationOptOut`, `invitationSnoozedUntil`, sources, exclusions | preferences |

Differences from the current `docs/mcp-apps.md` design (to reconcile before Apply): `generate_wrapped` there takes
`source` (`m365` | `demo`) and returns a browser deep link - it has no `mode`/period/sources/`maxCredits`;
`save_user_review` supports accept / edit / hide (+ `choose-defining`) but not `rejected` (map "It's wrong" to hide
or add reject); `request_report_export` returns a single signed `#/export/{reportId}` link rather than formats.

Open question for the MCP owner: there is no tool that accepts an `IntelligencePatch` from an agent
(needed by the B2 premium agent, and by this agent if it ever proposes narrative patches). Proposed:
`generate_wrapped` accepts `patch` when `mode` is a premium or standard mode, or a dedicated
`submit_intelligence_patch` tool.

## Channels and MCP Apps

- **Microsoft Teams + Microsoft 365 Copilot** are the target channels (no charge for licensed users in
  Microsoft 365 channels).
- The interactive player (`open_wrapped`, MCP App `ui://workwrapped/player.html`) is documented for
  **Microsoft Copilot harness** agents in Microsoft Copilot and preview chat, "not supported in Teams or web chat"
  ([mcp-apps](https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/mcp-apps)). For this
  standard-harness agent MCP App rendering is **unverified**, so `OpenMyWrapped` always also sends an
  Adaptive Card with an `Action.OpenUrl` to the web app. The documented MCP Apps route in Microsoft 365
  Copilot is the declarative agent in `agents/declarative-agent/`.

## Placeholders to fill before Apply

| Placeholder | Where | Value |
|---|---|---|
| `{{WW_MCP_CONNECTOR_ID}}` | `connectionreferences.mcs.yml` | Connector id of the WorkWrapped MCP custom connector (from Power Apps > Custom connectors, or a Get after adding the tool in the portal) |
| `{{WW_PREFERENCES_FLOW_ID}}` | `topics/ManageInvitationPreferences`, `topics/DeleteMyReportAndData` | Workflow id of `ww-update-invitation-preference` (agents/flows) |
| `YOUR-WEB-HOST` | `agent.mcs.yml` (instructions), `topics/OpenMyWrapped` | Host of your web app without scheme, e.g. `wrapped.contoso.com`. Deliberately not a `{placeholder}`: braces in instructions and messages are parsed as Power Fx. `deploy.ps1 -IncludeCopilotStudio` replaces it. |
| connector placeholders | `connector/*` | from `scripts/register-entra-apps.ps1` output (`.env.local`) |

## Confidence in the hand-authored YAML

Verified against official templates/fixtures (microsoft/vscode-copilotstudio, microsoft/skills-for-copilot-studio):
file layout, `GptComponentMetadata`, `settings.mcs.yml` keys, `AdaptiveDialog`, `OnRecognizedIntent` +
`triggerQueries`, `OnConversationStart`, `modelDescription`, `inputs`/`AutomaticTaskInput` + `inputType` /
`outputType`, `SendActivity`, `Question` with prebuilt entities, `ConditionGroup`, `SetVariable` with `init:`,
`EndDialog`, MCP `TaskDialog`.

**Unverified - check after the first Apply + Get round trip:**
- closed-list questions (`EmbeddedEntity` / `ClosedListEntity`) and comparing choices with `Text(Topic.X)`;
  if the designer rewrites the condition, keep the designer's form;
- `SendActivity` attachments with `AdaptiveCardTemplate` Power Fx records, and `{...}` formula interpolation
  in message text;
- `InvokeFlowAction` binding shape (`input.binding`, `output.binding`, `flowId`);
- `conversationStarters` in `agent.mcs.yml`; `accessControlPolicy: Any` (copied from an extension fixture);
- `authenticationMode: Integrated` == "Authenticate with Microsoft" (likely, not documented).

Apply cannot create connections: create the MCP connection (tool) once in the portal, then bind it.
