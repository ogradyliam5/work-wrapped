# WorkWrapped capability matrix

What WorkWrapped 1.0 relies on in Microsoft 365 and Azure, how sure we are that each part works, what
it needs and what happens if it doesn't. Reviewed 8 December 2026 against Microsoft Learn; the earlier
research (6 December) was done in the project's development tenant (Ireland).

**Availability**: *verified* means exercised against a real tenant or subscription; *tested locally*
means covered by tests and builds but not yet run in a real tenant; *likely* means documented as
available but not yet exercised here; *unverified* is a specific doubt with a fallback
([status.md](status.md#not-yet-verified-in-a-real-tenant)). **Observed cost** is not yet measured
anywhere: nothing has been deployed with 1.0.

## Matrix

| Capability | Used for | Availability | Licensing and cost | Auth | Fallback |
|---|---|---|---|---|---|
| **Microsoft Graph, delegated** (mail, calendar, chats, files search, Planner, To Do; channel messages only if the person turns them on) | Reading the person's own year | verified (before 1.0, on a real tenant) | Included; no per-call charge | The person's own delegated token; admin consent in practice ([permissions](deployment.md#permissions-workwrapped-asks-for)) | A source that's denied is marked unavailable and the story carries on |
| `$count` on mail lists (`ConsistencyLevel: eventual`) | Sizing mail up front for honest progress | unverified on Outlook | Included | As above | Progress counts up instead; no number depends on it |
| Microsoft Search (`/search/query`, driveItem) | Files the person created or edited | verified | Included | `Files.Read.All` (delegated) | None needed: files are footnoted as "can miss a few" |
| **Azure App Service** (Linux, Node 24): F1, B1, P0v3 with autoscale | Serving the web app, `/config.json`, `/teams-app.zip` and the Copilot add-on | tested locally (template compiles; release bundle smoke-tested) | Free €0, Team ~€12, Organisation ~€56–€170 a month ([costs.md](costs.md)) | HTTPS only, TLS 1.2+ | - |
| `WEBSITE_RUN_FROM_PACKAGE` with a GitHub release URL | Running the release package without a build step | unverified (GitHub redirects to a storage host) | - | - | `az webapp deploy` with the downloaded package |
| **Microsoft Graph Bicep extension** | Creating the app registration from `infra/main.bicep` (`uniqueName` as the key, no secrets) | `az deployment group validate` verified in a real tenant; **confirmed not working** from Azure portal custom deployments (`Authorization_RequestDenied` even for Global Admin) | Free | The deployer's own CLI / Cloud Shell sign-in: Application Developer or higher | The Deploy to Azure button uses `infra/portal.json` (Azure resources only) + `nextStepCommand` in Cloud Shell; or use `deploy/install.ps1` directly |
| Deploy to Azure button (`infra/portal.json` + `createUiDefinition.json`) & Cloud Shell installer (`deploy/install.ps1`) | Portal wizard (pure Azure ARM) + one-line Cloud Shell Entra setup, or single-step Cloud Shell installer with F1 quota fallback | tested locally (zero Graph resources in `portal.json`, wizard tier logic 1–100,000, quota fallback, carry-over) | Free | Azure portal + Cloud Shell sign-in | Clone the release tag and run `./deploy/deploy.ps1` directly |
| User-assigned managed identity as a federated credential | The server's on-behalf-of exchange without a client secret | tested locally; unverified on F1 | Free | Federated identity credential on the app registration | Team or above for the Copilot add-on |
| Azure Table storage | Copilot build progress across instances (Organisation) | tested locally | Cents a month | The managed identity (Storage Table Data Contributor) | - |
| **Teams personal tab** with Nested App Authentication | "My Wrapped" in Teams, Outlook and the Microsoft 365 app | tested locally (sign-in popup in a Teams frame, stubbed) | Free | `brk-multihub://<host>` redirect on the registration | Share the web address |
| Teams admin center: upload, permission and setup policies | Rolling the app out to staff | likely | Free | Teams Administrator | Users install it from the app catalogue |
| **MCP Apps in declarative agents** (Microsoft 365 Copilot) | The player inside Copilot chat (`open_wrapped`, `get_wrapped_scene`, `start_generation`) | verified in a real tenant (December 2026): the agent built a story and played it in Copilot chat | Included with a Microsoft 365 Copilot licence; the server adds no AI cost | Entra SSO, registered once in the Teams Developer Portal | Every tool result ends with a link into the web app |
| Entra SSO for MCP plugins | Copilot calling the server as the person | verified in a real tenant (December 2026) | Free | Copilot's token store (`ab3be6b7-…`) pre-authorised; the SSO registration's Application ID URI added to the registration | - |
| Copilot widget origin (`{sha256(host)}.widget-renderer.usercontent.microsoft`) | CORS for the MCP App | unverified (64 vs 32 hex characters) | - | - | `WW_ALLOWED_ORIGINS` override |
| `/me/drive/recent` | Not used | documented as returning no data after November 2026 | - | - | Search plus the Copilot Chat and Cowork folders |

## Not used in 1.0

These were researched for earlier versions and removed, because they added setup steps and cost
without changing what the story shows: Copilot Studio agents (standard and Microsoft Copilot harness),
Microsoft 365 Copilot Cowork skills, the Microsoft 365 Copilot Chat API (`/beta`) and Retrieval API,
the Work IQ API, Power Automate flows and Adaptive Card invitations, Copilot Credit budgets, and Azure
Static Web Apps. WorkWrapped still *reads* files that Copilot Chat and Cowork saved in the person's
OneDrive, as part of their year.

## Sources

- Graph permissions - https://learn.microsoft.com/graph/permissions-reference
- Throttling and Outlook's per-mailbox limit - https://learn.microsoft.com/graph/throttling-limits
- Advanced queries and `$count` - https://learn.microsoft.com/graph/aad-advanced-queries
- Microsoft Search API - https://learn.microsoft.com/graph/api/resources/search-api-overview
- Run from package - https://learn.microsoft.com/azure/app-service/deploy-run-package
- App Service plans and pricing - https://azure.microsoft.com/pricing/details/app-service/linux/
- Microsoft Graph Bicep extension - https://learn.microsoft.com/graph/templates/bicep/overview-bicep-templates-for-graph
- createUiDefinition - https://learn.microsoft.com/azure/azure-resource-manager/managed-applications/create-uidefinition-overview
- Deploy to Azure button - https://learn.microsoft.com/azure/azure-resource-manager/templates/deploy-to-azure-button
- Workload identity federation for managed identities - https://learn.microsoft.com/entra/workload-id/workload-identity-federation-config-app-trust-managed-identity
- Nested App Authentication - https://learn.microsoft.com/microsoftteams/platform/concepts/authentication/nested-authentication
- Teams app setup policies - https://learn.microsoft.com/microsoftteams/teams-app-setup-policies
- MCP apps in declarative agents - https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-mcp-apps
- Entra SSO for MCP plugins - https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-authentication-entra-sso
- Copilot licence options - https://learn.microsoft.com/copilot/plan/copilot-license-options
