# WorkWrapped capability matrix

Researched 2026-12-06 against current Microsoft Learn (and Microsoft blogs / GitHub where Learn is silent).
Checked in the project's development tenant (Ireland) and its Power Platform Developer environment (US); results in your tenant depend on its licences and settings.

**Availability** - *verified*: confirmed in this tenant by a read-only check today; *likely*: documented as
available for this licence/region but not yet exercised here; *unknown*: not documented clearly or depends on
admin/commercial setup we can't see. **Observed cost** is "not yet measured" everywhere: nothing has been deployed.

Read-only checks run today: `az rest GET /subscribedSkus` (Copilot Business: 1 assigned; Copilot Studio
`Power_Virtual_Agents`: **Suspended, 0 units**; `CCIBOTS_PRIVPREV_VIRAL` trial: 1; `MICROSOFT_AGENT_FRONTIER_NO_TEAMS`:
25 enabled, 0 assigned); `pac copilot list` (17 published agents in the Developer env - authoring and publishing
work; no WorkWrapped agent yet); `az ad app list` (no WorkWrapped app registrations yet).

## Matrix

| Feature | Availability in this tenant | Licensing | Harness | Channels | Auth | Expected cost | Observed cost | Deployment mechanism | Fallback |
|---|---|---|---|---|---|---|---|---|---|
| **Copilot Studio standard harness agent** (WorkWrapped, Version A) | verified (publishing works in Dev env) | Usage by Microsoft 365 Copilot-licensed users, authenticated, in Copilot Chat/Teams/SharePoint: **no charge** ("non-billed credits", fair use). Unlicensed users / other channels: Copilot Credits [BR][MU] | Standard | Teams, Microsoft 365 Copilot, SharePoint (free for licensed); web/custom (billed) | Entra end-user (Integrated, "Authenticate with Microsoft") | GBP 0 for licensed users in M365 channels | not yet measured | VS Code extension Apply (source in `agents/copilot-studio/workwrapped`) or solution import via `pac` | Web app only (V0/A run in browser without the agent) |
| **Microsoft Copilot harness agent** (WorkWrapped Premium, B2) | likely (GA in production-ready preview; **no credits in tenant** → blocked until capacity/PAYG) | **All** activity billed in Copilot Credits incl. build, preview, evaluation; never covered by M365 Copilot licence [MU][UBB]. Dev/trial envs billed since 2026-09-01 | Microsoft Copilot harness (PPAC "Harness" column shows **"GitHub Copilot"**) | Microsoft Copilot, Teams, demo site, web embed [FAQ-H] | Entra end-user; manual auth not supported | Target GBP 1-3 / generation, ceiling GBP 5 | not yet measured | Portal (no verified source format); skills uploaded as SKILL.md/.zip | Cowork (B1) or analytics-only |
| Generative orchestration | verified (standard) | Agent action 5 credits, generative answer 2, tenant graph grounding 10 - **no charge** for licensed users in M365 channels [BR] | Standard (`GenerativeActionsEnabled: true`) | as agent | as agent | GBP 0 (licensed) | not yet measured | `settings.mcs.yml` | Classic topics with trigger phrases |
| First-party models (default model) | likely | Default **GPT Chat Latest (Nov 2026)**; included for licensed users [MODS] | Standard | as agent | - | GBP 0 (licensed) | not yet measured | Model left at default | - |
| Deep reasoning (standard harness, preview) | likely | Uses Azure OpenAI o3; "consumes billed Copilot Credits"; rate table lists premium AI tools as no charge for licensed users - **contradictory → treat as billed** [DR][BR] | Standard | as agent | - | Avoid (0 enabled) | not yet measured | Settings toggle (off) | Default model |
| Reasoning / model choice (Copilot harness) | likely | Billed per tokens; GPT-6.x, Claude, Grok etc. Claude **off by default in EU/EFTA/UK** and processed outside EU Data Boundary [MODH] | Copilot harness only | - | - | Smallest adequate GPT model | not yet measured | Build tab model dropdown | - |
| Child agents | likely | Included in agent billing; no separate per-invocation rate documented (unverified) [AOA][BR] | **Standard only** (not on Copilot harness) | - | - | GBP 0 (licensed, to benchmark) | not yet measured | Added inside parent agent | Single agent (default) |
| Connected agents / A2A | likely | As above | Standard; Copilot-harness agents connect only to Copilot-harness agents; **standard and Copilot-harness agents can't invoke each other** [FAQ-H] | - | - | n/a | n/a | not used | Hand-off via `generate_wrapped` + user opens premium agent |
| Agent flows ("When an agent calls the flow") | likely | 13 credits/100 actions; **no charge** when called by a standard agent while a licensed authenticated user interacts; test runs free; autonomous/other triggers billed [BR][MU] | Standard | - | Flow owner's connections | GBP 0 (licensed) | not yet measured | Solution import (`agents/flows/ww-update-invitation-preference.json`) | Topic-only (no list sync) |
| AI prompts (prompt tool) | likely | No charge inside a standard agent for licensed users; **always billed inside agent flows**, even test runs [MU][AIB] | Standard (Copilot harness: replaced by skills) | - | - | Not used | n/a | - | Instructions/topics |
| Power Automate cloud flows (Teams, SharePoint, O365 Groups/Users - standard connectors) | likely | Microsoft 365 seeded Power Automate rights (standard connectors); Dataverse would need Premium | n/a | Teams personal chat | Service-account connections | GBP 0 | not yet measured | Solution import, connection references | Manual Teams message / email |
| Proactive Teams card **posted as the agent** | likely | As flows above | **Standard only** (not Copilot harness) [PRO] | Teams personal chat only | Recipient must have agent installed, not blocked, shared | GBP 0 | not yet measured | Teams connector: Post as **Microsoft Copilot Studio agent**, Post in **Chat with agent** | Flow bot card (loses agent context) |
| MCP tool in Copilot Studio | likely | Agent action rate (inferred); no charge for licensed users | Standard & Copilot harness | as agent | OAuth 2.0 manual (Entra), per-user connection (`Invoker`) | GBP 0 (standard, licensed) | not yet measured | MCP wizard or custom connector (`x-ms-agentic-protocol: mcp-streamable-1.0`, `InvokeMCP`); Streamable HTTP only [MCP] | Web deep link |
| **MCP Apps in Copilot Studio** | likely (Copilot harness); **unknown** (standard) | As agent | Documented only for **Microsoft Copilot harness** | **Microsoft Copilot and Copilot Studio preview chat; not Teams or web chat** (claim revalidated) [APPS-CS] | Via the MCP connection | as agent | not yet measured | `_meta.ui.resourceUri` `ui://…`, MIME `text/html;profile=mcp-app`, `_meta.ui.csp` connectDomains/resourceDomains | Adaptive Card + `Action.OpenUrl` deep link |
| **MCP Apps in declarative agents** (Microsoft 365 Copilot) | likely (GA in Copilot Chat since Mar 2026) | Included with M365 Copilot licence | Declarative agent (M365 Copilot orchestrator) | Copilot web/desktop (other hosts unverified; fullscreen not in all hosts) [APPS-DA] | OAuth 2.1 or **Entra SSO** (`OAuthPluginVault`); anonymous dev only | GBP 0 (licensed) | not yet measured | Agents Toolkit (`agents/declarative-agent`), app manifest 1.31, DA 1.9, plugin 2.4 `RemoteMCPServer` | Standard agent + web link |
| Declarative agent with MCP via Agents Toolkit | likely (Custom App Upload + Copilot access needed) | Included with M365 Copilot licence | n/a | Microsoft 365 Copilot | Entra SSO auth config + pre-authorise `ab3be6b7-…` | GBP 0 | not yet measured | `atk provision` / publish to org catalog (admin approval). Learn now recommends WIQD tooling | Copilot Studio agent |
| **Microsoft 365 Copilot Chat API** | likely (beta) | Included for M365 Copilot-licensed users; no app-only; preview, **beta only** ("not supported in production") [CHAT] | n/a (Graph) | Web app (delegated) | Delegated: Sites.Read.All, Mail.Read, People.Read.All, OnlineMeetingTranscript.Read.All, Chat.Read, ChannelMessage.Read.All, ExternalItem.Read.All (**4 need admin consent**) | GBP 0 | not yet measured | `POST /beta/copilot/conversations` → `/{id}/chat` or `/chatOverStream`; `locationHint.timeZone` required; global cloud only | Analytics-only |
| **Microsoft 365 Copilot Retrieval API** | likely (GA v1.0) | Included for licensed users; PAYG preview USD 0.10/call for unlicensed (SharePoint/connectors only, **not OneDrive**) [RET] | n/a | Web app (delegated) | Files.Read.All + Sites.Read.All (ExternalItem.Read.All for connectors) | GBP 0 | not yet measured | `POST /v1.0/copilot/retrieval`, 1-25 results, query ≤ 1,500 chars, 200 req/user/hour; invalid KQL runs **unscoped** | Graph search |
| **Work IQ** (in Copilot harness agents) | likely | Usage-billed; for licensed users "subject to usage-based billing for custom and third-party agents" [WIQ] | Copilot harness (default tool) | as agent | End-user | Part of B2 budget | not yet measured | Build > Tools > Work IQ > Sources (write ops **on by default** - turn off) [WIQ-CS] | Retrieval API (A) |
| Work IQ API (REST / MCP / A2A) | likely | Copilot Credits, independent of M365 Copilot licence; scope `WorkIQAgent.Ask` (admin consent) [WIQAPI] | n/a | - | Delegated only | Billed - **not used** | n/a | `https://workiq.svc.cloud.microsoft/rest/…` | Chat API (beta, included) |
| **Microsoft 365 Copilot Cowork** (B1) | unknown (GA June 2026; access only via a usage-billing **spending policy**; no credits/policy seen) | **Not included** in Copilot Business; Copilot Credits for model responses, tool/skill calls etc. EU Data Boundary tenants: **GPT models only** [COW][COW-MOD] | n/a | Cowork (web/desktop; custom skills not on mobile) | User | Target GBP 1-3, ceiling GBP 5 | not yet measured | M365 admin center > Copilot > Cost Management > spending policy selecting Cowork | Copilot-harness agent (B2) or analytics-only |
| Cowork custom skills | likely | As Cowork | n/a | Cowork | User | as Cowork | not yet measured | `SKILL.md` + YAML front matter (`name` kebab-case = folder, `description` ≤ 1,024); OneDrive `/Documents/Cowork/skills/<name>/` or Plugins > Add > Upload `.md/.zip/.skill`; ≤ 20 companion files, 10 MB [COW-USE][COW-PLG] | Paste instructions into a session |
| Cowork cost tools | likely | Free (`/cost` uses no credits) | n/a | Cowork | User | GBP 0 | n/a | `/cost`, Settings > Usage; **no pre-run estimate**; approximate, not billing records [COST] | PPAC/M365AC dashboards |
| Teams app setup policies (pre-install/pin) | likely | Teams admin | n/a | Teams | Teams admin | GBP 0 | n/a | Teams admin center > Teams apps > Setup policies (read-only under app-centric management → Manage apps) [SETUP] | Users install from the agent link |
| Graph: install app for user | likely | - | n/a | Teams | `TeamsAppInstallation.ReadWriteForUser(.All)` (installing another app) | GBP 0 | n/a | `POST /users/{id}/teamwork/installedApps` with org-catalog app id [INSTALL] | Setup policy |
| Adaptive Cards in Teams | verified (spec) | - | Standard | Teams ≤ **1.5** (Copilot Studio); `Action.Execute` not in Microsoft Copilot channel [AC] | - | GBP 0 | n/a | `agents/teams/cards` | Plain text + link |
| Copilot Studio VS Code extension (clone/apply) | likely | Maker licence | Standard | - | Maker sign-in | GBP 0 | n/a | Apply updates the live (unpublished) agent; **cannot create connections** [VSC] | Portal authoring |
| Copilot Credits pay-as-you-go | unknown (no billing plan seen; 3 Azure subscriptions exist) | **USD 0.01/credit** [PAYGM] | all | - | - | - | not yet measured | PPAC billing policy → Azure subscription; **Production/Sandbox envs only** [PAYGSET] | Prepaid pack |
| Copilot Credit capacity pack / P3 | not present (`Power_Virtual_Agents` suspended) | **USD 200 / 25,000 credits / month**; P3 pre-purchase up to 20 % saving [PRICE] | all | - | - | - | n/a | M365 admin center purchase | PAYG |
| Environment credit allocation + "Draw from tenant" off | likely | - | all | - | PPAC admin | Hard cap for prepaid (PAYG still flows if linked) | n/a | PPAC > Licensing > Copilot Studio > Manage Copilot Credits [MU] | Agent limit |
| Agent monthly limit (Stop usage) | likely | - | all | - | PPAC admin | Cap per agent; **not instant**, doesn't stop agent flows, needs prior consumption [MU][BR] | n/a | PPAC > Manage Agents > Set limit | Env allocation |
| M365 admin center spending policies | likely | - | Cowork, Work IQ API, Copilot Studio (resource scope) | - | M365 admin | Per-user/group limits; enforced asynchronously (can overrun) [M365CS][COW-GOV] | n/a | Copilot > Cost Management > Add spending policy | PPAC caps |

## Findings (surprises vs the brief's assumptions)

1. **Harness naming.** Learn calls it the *Microsoft Copilot harness*; PPAC's Harness column and the pricing page
   say **"GitHub Copilot"**. A third, the *Customer Conversation harness*, also exists.
2. **B2 is billed for everything** - building, testing, evaluating and running - regardless of licence, and
   **Developer/trial environments became billable on 2026-09-01**. With no Copilot Credits in this tenant,
   makers can't even preview a Copilot-harness agent. PAYG can only attach to **Production/Sandbox** envs.
3. **Capabilities are split across harnesses.** Proactive Teams messages: standard harness only. MCP Apps in
   Copilot Studio: documented for the Copilot harness only, and **not in Teams or web chat**. Child agents:
   standard only. Standard and Copilot-harness agents **can't call each other**. So WorkWrapped needs the
   standard agent (invitations, A) + a separate premium agent (B2) + a declarative agent for in-Copilot player.
4. **The MCP Apps claim is confirmed** (wording: "Microsoft Copilot and Copilot Studio preview chat … not
   supported in Teams or web chat"), scoped to Copilot-harness agents.
5. **Copilot Chat API is still beta/preview** with seven delegated scopes (four admin-consent). Microsoft
   now steers new apps to the **Work IQ API**, which is **credit-metered even for licensed users** - so it is not
   a GBP 0 option. Retrieval API is GA (v1.0); its PAYG option excludes OneDrive.
6. **Cowork is GA but not included in Copilot Business**; access is granted *only* by a spending policy, limits
   are enforced asynchronously, there is **no pre-run cost estimate**, and EU Data Boundary tenants get **GPT
   models only**. Cowork capacity shares the same prepaid pool as Copilot Studio.
7. **Deep reasoning (standard harness)** is documented as consuming billed credits; keep it off to stay at GBP 0.
8. **Agent limits are soft-ish**: applied with a delay, don't stop agent flows, and require prior consumption;
   Azure budgets only notify. The real hard cap is a dedicated environment allocation with tenant draw off and
   no PAYG link.
9. **EU Data Boundary**: Copilot Studio is only in EUDB scope if *all* environments are in EUDB regions - this
   tenant's environments are mostly US. Prefer a Europe-region environment for WorkWrapped (open question).
10. **Licence wording**: no Learn page explicitly says the Chat/Retrieval API "Microsoft 365 Copilot licence"
    condition or the standard-harness zero-rating covers **Copilot Business** (the licence page says it provides
    "the same Microsoft Copilot capabilities") - **unverified**, test with the dev account.
11. **Source format**: the VS Code extension cannot create connections; MCP tools are `TaskDialog` with
    `InvokeExternalAgentTaskAction` + `ModelContextProtocolMetadata`; generative orchestration is
    `GenerativeActionsEnabled`. Learn's own samples are inconsistent (`.mcs.yaml` vs `.mcs.yml`).

## Sources

- [H] Harnesses overview - https://learn.microsoft.com/microsoft-copilot-studio/harnesses-overview
- [FAQ-H] Copilot harness FAQ - https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/faqs-copilot-harness
- [UBB] Usage-based billing overview (Copilot harness) - https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/billing-credit-overview
- [MU] Manage costs for Copilot-harness agents - https://learn.microsoft.com/power-platform/admin/manage-usage-microsoft-copilot-harness
- [BR] Billing rates and management - https://learn.microsoft.com/microsoft-copilot-studio/requirements-messages-management
- [BL] Licensing (standard harness) - https://learn.microsoft.com/microsoft-copilot-studio/billing-licensing
- [MODS] Select agent model (standard) - https://learn.microsoft.com/microsoft-copilot-studio/authoring-select-agent-model
- [MODH] Model availability (Copilot harness) - https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/authoring-agent-model-availability
- [DR] Reasoning models - https://learn.microsoft.com/microsoft-copilot-studio/authoring-reasoning-models
- [AOA] Add other agents - https://learn.microsoft.com/microsoft-copilot-studio/authoring-add-other-agents
- [AIB] AI Builder credit management - https://learn.microsoft.com/ai-builder/message-management
- [PRO] Proactive Teams messages - https://learn.microsoft.com/microsoft-copilot-studio/advanced-proactive-message
- [MCP] Connect an existing MCP server - https://learn.microsoft.com/microsoft-copilot-studio/mcp-add-existing-server-to-agent
- [APPS-CS] MCP apps in Copilot Studio - https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/mcp-apps
- [APPS-DA] MCP apps in declarative agents - https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-mcp-apps ; troubleshooting https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-mcp-apps-troubleshooting ; GA blog https://devblogs.microsoft.com/microsoft365dev/mcp-apps-now-available-in-copilot-chat/
- MCP Apps spec (SEP-1865) - https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx
- Build MCP plugins / dynamic discovery / Entra SSO - https://learn.microsoft.com/microsoft-365/copilot/extensibility/build-mcp-plugins ; https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-dynamic-tool-discovery ; https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-authentication-entra-sso
- Manifests - app 1.31 https://learn.microsoft.com/microsoft-365/extensibility/schema/ ; DA 1.9 https://learn.microsoft.com/microsoft-365/copilot/extensibility/declarative-agent-manifest-1.9 ; plugin 2.4 https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-manifest-2.4
- [CHAT] Copilot Chat API - https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/chat/overview ; https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/chat/copilotconversation-chat
- [RET] Retrieval API - https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/retrieval/overview ; PAYG https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/retrieval/paygo-retrieval
- Copilot APIs overview - https://learn.microsoft.com/microsoft-365/copilot/extensibility/copilot-apis-overview
- [WIQ] Work IQ - https://learn.microsoft.com/microsoft-365/copilot/extensibility/work-iq/ ; [WIQAPI] https://learn.microsoft.com/microsoft-365/copilot/extensibility/work-iq/api-overview ; [WIQ-CS] https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/add-work-iq
- [COW] Cowork access & governance - https://learn.microsoft.com/copilot/cowork/cowork-access ; [COW-GOV] https://learn.microsoft.com/copilot/cowork/cowork-admin-governance ; what's new https://learn.microsoft.com/copilot/cowork/whats-new
- [COW-MOD] Cowork models - https://learn.microsoft.com/copilot/cowork/cowork-models
- [COW-USE] Use Cowork (skills) - https://learn.microsoft.com/copilot/cowork/use-cowork ; [COW-PLG] plugin development - https://learn.microsoft.com/copilot/cowork/cowork-plugin-development ; customize/upload - https://learn.microsoft.com/copilot/cowork/cowork-customize
- [COST] Copilot Credit usage, /cost - https://learn.microsoft.com/copilot/implement/usage-based-billing-copilot-credits-cost
- [M365CS] M365AC cost management for Copilot Studio - https://learn.microsoft.com/copilot/implement/usage-based-billing-manage-copilot-studio-costs
- Copilot Business UBB FAQ - https://learn.microsoft.com/microsoft-365/commerce/usage-based-billing-faq-microsoft-365-copilot-business
- [PAYGM] PAYG meters - https://learn.microsoft.com/power-platform/admin/pay-as-you-go-meters ; [PAYGSET] https://learn.microsoft.com/power-platform/admin/pay-as-you-go-set-up
- [PRICE] Copilot Studio pricing - https://www.microsoft.com/en-us/microsoft-365-copilot/pricing/copilot-studio
- [SETUP] Teams app setup policies - https://learn.microsoft.com/microsoftteams/teams-app-setup-policies ; https://learn.microsoft.com/microsoftteams/install-teams-apps
- [INSTALL] Install app for user - https://learn.microsoft.com/graph/api/userteamwork-post-installedapps
- Publish agent to Teams - https://learn.microsoft.com/microsoft-copilot-studio/publication-add-bot-to-microsoft-teams
- [AC] Adaptive Cards in Copilot Studio - https://learn.microsoft.com/microsoft-copilot-studio/adaptive-cards-overview
- [VSC] VS Code extension - https://learn.microsoft.com/microsoft-copilot-studio/visual-studio-code-extension-overview ; sync https://learn.microsoft.com/microsoft-copilot-studio/visual-studio-code-extension-synchronization
- Source schema/templates (experimental, not an official product) - https://github.com/microsoft/skills-for-copilot-studio ; extension repo https://github.com/microsoft/vscode-copilotstudio
- Data residency - https://learn.microsoft.com/microsoft-copilot-studio/geo-data-residency ; https://learn.microsoft.com/power-platform/admin/geographical-availability-copilot
- Graph permissions - https://learn.microsoft.com/graph/permissions-reference
- Copilot licence options - https://learn.microsoft.com/copilot/plan/copilot-license-options ; agents in Copilot Chat https://learn.microsoft.com/copilot/manage/manage-agents-copilot-chat
