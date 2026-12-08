# WorkWrapped inside Microsoft 365 Copilot (MCP Apps)

WorkWrapped ships an MCP server (`apps/mcp-server`) whose `open_wrapped` tool renders the animated
WorkWrapped story **inside** the Copilot conversation as an MCP App, instead of only returning a
hyperlink. Every tool also returns plain text plus a deep link, so hosts without MCP Apps still work.

The add-on can also **build** a story, so someone who starts in Copilot never has to leave it: the
server reads their Microsoft 365 data on their behalf with the same `@workwrapped/pipeline` the browser
uses, saves the story to their own OneDrive and keeps nothing but build progress (see
[Server builds](#server-builds-copilot-add-on)).

```
 Microsoft 365 Copilot / Copilot Studio            WorkWrapped MCP server (stateless, Streamable HTTP)
 ┌──────────────────────────────┐   POST /mcp      ┌──────────────────────────────────────────────┐
 │ orchestrator ── tools/call ──┼─────────────────▶│ bearer check (Entra JWKS, aud, scp, tid)     │
 │                              │   Bearer token    │ identity = oid ─▶ store.forUser(identity)    │
 │ sandboxed iframe             │                   │   dev: Memory/FileLedgerStore (.data/<oid>)  │
 │  ui://workwrapped/player.html│◀── resources/read │   prod: OneDriveLedgerStore via OBO          │
 │  (ext-apps App + Wrapped-    │                   │ tools ─▶ text + structuredContent + _meta    │
 │   Player) ── callServerTool ─┼──(host proxies)──▶│ export ─▶ HMAC-signed 15-min web-app link    │
 └──────────────────────────────┘                   └──────────────────────────────────────────────┘
```

## What is implemented

| Tool | Purpose | Annotations |
| --- | --- | --- |
| `get_wrapped_status` | Does the user have a Wrapped; latest period, version, next steps | read-only |
| `get_wrapped_report` | Summary: headline metrics, top projects, top achievements (with event ids), coverage. No excerpts, links or e-mail addresses. Adaptive Card in `_meta["workwrapped/adaptiveCard"]` | read-only |
| `open_wrapped` | **MCP App**: `_meta.ui.resourceUri = "ui://workwrapped/player.html"`. Slides + evidence metadata in widget-private `_meta["workwrapped/player"]`; compact scene list in `structuredContent` | read-only |
| `get_wrapped_scene` | One scene (text + same player UI showing just that scene) | read-only |
| `get_project_details` | Share, activity by month, peak month, milestones, collaborators, keywords | read-only |
| `get_achievement_evidence` | Evidence items (source, date, ≤280-char excerpt, deep link) for an achievement/event | read-only |
| `get_coverage_summary` | Per-source status, record counts, retention gaps, lower bounds, permissions, funnel | read-only |
| `update_report_preferences` | Sources, content access, exclusions, aliases, after-hours, archetype/looking-ahead visibility | write, idempotent |
| `save_user_review` | accept / edit / hide / reject an event; `choose-defining` re-plans slides with `@workwrapped/story` `planSlides` (falls back to updating the defining scene in place) | write, idempotent |
| `request_report_export` | Returns a short-lived signed link `${WW_WEB_ORIGIN}/#/export/{reportId}?t=…` — never a file | read-only |
| `delete_my_data` | Delete one report, or everything: the whole `/WorkWrapped` folder (OneDrive keeps it in the recycle bin) and any build in progress; requires `confirm: true` | destructive |
| `generate_wrapped` | `m365` (default): starts a server build of the calendar year (same as `start_generation`); with `WW_SERVER_BUILDS=off`, a deep link to build it in the browser instead. `demo`: synthetic report (only when `WW_ALLOW_DEMO`) | write |
| `start_generation` | **MCP App** (progress view). Build a story here: `period` (`year`, `from`/`to`, `preset`, `name`), `detail` (`metadata-only` default, or `metadata-and-snippets`), optional `sources`. Checks consent first; if a permission is missing it returns a `#/connect` link and starts nothing. One active build per person | write |
| `get_generation_status` | Stage, percentage, per-source counts, report id when complete. `waitSeconds` (≤ 20) long-polls; progress notifications when the call carries a `progressToken` | read-only |
| `cancel_generation` | Cancels the build (its `AbortSignal`); nothing is saved | write |
| `edit_projects` | Rename, merge, hide or unhide projects (`@workwrapped/analytics` project edits; shares recomputed, metrics unchanged) | write |
| `exclude_person` | Hide a person from the circle and connection scenes (saved in preferences; future builds skip them), or show them again | write |
| `apply_story_patch` | Copilot's wording (narration, project names, event wording, rejections) through `validatePatch`/`applyPatch` as provider `copilot-orchestrator`; numbers can't change and nothing can be added | write |

`start_generation`, `get_generation_status` and `cancel_generation` are left out entirely when
`WW_SERVER_BUILDS=off` (the hosted variant). Every tool declares an `outputSchema`.

Descriptions are written for generative orchestration ("Use this when…", < 1,024 characters).
Server-level `instructions` tell the model the data is private and how to phrase lower-bound metrics.

**UI resource** — `ui://workwrapped/player.html`, MIME `text/html;profile=mcp-app` (`RESOURCE_MIME_TYPE`
from `@modelcontextprotocol/ext-apps`), one self-contained file built with Vite +
`vite-plugin-singlefile` (`apps/mcp-server/app/*` → `apps/mcp-server/dist/app/player.html`). It declares
`_meta.ui.csp = { connectDomains: [], resourceDomains: [] }` because scripts, CSS and fonts are inlined
and it makes no network requests. The view uses the ext-apps `App` client:

* `ontoolinput` / `ontoolresult` → reads `_meta["workwrapped/player"]` (falls back to calling
  `open_wrapped` via `callServerTool` if a host drops `_meta`), renders `WrappedPlayer` with `embedded`.
* `onExport(ids)` → `request_report_export` → `app.openLink(url)`.
* `onChooseDefiningAchievement(id)` → `save_user_review` (returns the re-planned slides in `_meta`).
* `onOpenEvidence(ids)` → `get_achievement_evidence` → small in-widget evidence sheet (excerpts are
  fetched on demand; the bulk payload carries evidence metadata only).
* `onOpenLink(url)` → `app.openLink` (anchors don't navigate inside Copilot).
* Host theme/styles/fonts from `getHostContext()` (+ `onhostcontextchanged` where supported);
  `overflow: hidden` to avoid a double scrollbar; loading / empty / error states.
* "Play full screen" calls `requestDisplayMode({ mode: "fullscreen" })`. Shown unless the host
  reports `availableDisplayModes` without fullscreen (M365 Copilot doesn't report that list).
* `onSlideChange` → debounced `updateModelContext` ("user is viewing scene 5: …") when supported.

When there is no story yet, or a build is running, the widget shows the views in `app/views.tsx`
(widget-private `_meta["workwrapped/app"]`), styled with the story's own identity (Bricolage Grotesque,
Unbounded, the Ember `ww-` palette tokens) and without `<form>` elements, which hosts sandbox away:

* **Setup**: the period presets from `@workwrapped/pipeline/period` (this year so far, last year, the last
  12 or 6 months), custom dates with an optional name, and the detail level. Calls `start_generation`.
* **Progress**: stage, a progress bar and per-source counts, long-polling `get_generation_status`; a
  Cancel button; when the build completes it calls `open_wrapped` and the story plays.
* **Consent**: the missing permissions and a button that opens the `#/connect` link.

Tokens and configuration never reach the UI: it only sees tool results and `callServerTool` responses.

**Portable export** — `@workwrapped/export`: `buildShareBundle(report, slideIds)` (selected + shareable
slides only; strips evidence ids, excerpts/quotes, links, e-mail addresses, defining-moment
alternatives; validated with `ShareBundle`), `renderPortableHtml(bundle, template)` (JSON data island
with `<`, `>`, `&`, U+2028/2029 escaped), `exportPortableHtmlFile(bundle, outPath)`, and an offline
template (`packages/export/dist/portable-template.html`, CSP `default-src 'none'`).

## Verified host support (Microsoft Learn, checked 2026-12-06)

| Capability | M365 Copilot (declarative agent, MCP plugin) | Copilot Studio agent in Microsoft Copilot / preview chat | Copilot Studio in Teams or web chat |
| --- | --- | --- | --- |
| Renders MCP Apps (`_meta.ui.resourceUri`, `text/html;profile=mcp-app`) | ✅ | ✅ | ❌ (use deep link) |
| Tool input / result to the view, incl. result `_meta` | ✅ (`params._meta` supported) | ✅ | – |
| `callServerTool` / `tools/call` from the view | ✅ | ✅ | – |
| `resources/read` from the view | not listed | ✅ | – |
| `openLink` | ✅ | ✅ (http/https) | – |
| `sendMessage` (`ui/message`) | ✅ | ✅ | – |
| `updateModelContext` | ✅ (replacement for widget state) | ✅ (runtime limits) | – |
| `requestDisplayMode` | ✅ fullscreen only; not in every Copilot host | ✅ inline + fullscreen in side pane | – |
| `getHostContext()` theme / locale / displayMode | ✅ | ✅ partial (theme, language/region, display mode) | – |
| `availableDisplayModes`, `onhostcontextchanged`, `onteardown`, `sendLog`, `ontoolcancelled`, partial input | ❌ | ❌ cancellation, partial input, logging | – |
| File download / upload from the view | ❌ | ❌ download | – |
| `_meta.ui.visibility` | ✅ | – | – |
| `_meta.ui.csp` connect/resource domains | ✅ (`frameDomains`, `baseUriDomains`, `domain`, `prefersBorder` ❌) | ✅ (undeclared domains blocked) | – |
| Annotations | `readOnlyHint` ✅; destructive/idempotent/openWorld ❌ | – | – |
| Auth | OAuth 2.1, Entra SSO; anonymous for dev only | None / API key / OAuth 2.0 (dynamic discovery, dynamic, manual) | – |
| Transport | remote MCP server | Streamable HTTP only (SSE dropped after Aug 2025) | – |

Notes that shaped the implementation:

* Copilot renders widgets on `{sha256(mcp-domain)}.widget-renderer.usercontent.microsoft`; both the
  server and the IdP must allow it. `copilotWidgetOrigin()` computes it from `WW_PUBLIC_URL` and adds it to
  the CORS allow-list (verify with https://aka.ms/mcpwidgeturlgenerator; one Learn search snippet shows a
  `.com` suffix — override with `WW_ALLOWED_ORIGINS` if needed).
* Large data belongs in `_meta` with a concise `content` summary (tool-result expiry), descriptions
  ≤ 1,024 chars, avoid duplicating widget content in model text, use `app.openLink` for links,
  hide fullscreen when unsupported, `overflow: hidden`.
* MCP Apps in Copilot Chat are GA since March 2026.
* `destructiveHint` isn't honoured by M365 Copilot, so `delete_my_data` also requires `confirm: true`.
* For Entra SSO, Copilot's Enterprise token store (`ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b`) is the
  calling client and a new Application ID URI becomes a token audience; when OBO needs consent for the
  OneDrive ledger the server answers **401** so Copilot re-prompts (implemented for `WW_STORE=onedrive`).
  Consent for the data a build reads goes through the web app's `#/connect` page instead (see below).

Sources:
[MCP apps in M365 Copilot](https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-mcp-apps) ·
[Troubleshoot MCP apps](https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-mcp-apps-troubleshooting) ·
[MCP app UX guidelines](https://learn.microsoft.com/plugins/plugin-mcp-apps-ui-guidelines) ·
[Entra SSO for MCP plugins](https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-authentication-entra-sso) ·
[Build an MCP plugin](https://learn.microsoft.com/plugins/build-mcp-plugins) ·
[MCP apps in Copilot Studio](https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/mcp-apps) ·
[Connect Copilot Studio to an MCP server](https://learn.microsoft.com/microsoft-copilot-studio/mcp-add-existing-server-to-agent) ·
[GA statement (Power Apps)](https://learn.microsoft.com/power-apps/maker/model-driven-apps/generate-mcp-app-widgets) ·
[Debug plugins with dev tunnels](https://learn.microsoft.com/plugins/plugin-debug-local)

## Fallback order

1. **MCP App** — `open_wrapped` / `get_wrapped_scene` render the player in the conversation.
2. **Authenticated deep link** — every result's text ends with a link into the web app
   (`#/report/{id}[?slide=…]`, `#/generate`, `#/export/{id}?t=…`); the web app signs the user in with
   their own Entra identity, so the link alone grants nothing.
3. **Adaptive Card summary** — `get_wrapped_report` returns a v1.5 card in
   `_meta["workwrapped/adaptiveCard"]` for card-capable channels (e.g. a Copilot Studio topic in Teams).
4. **Portable HTML** — from the export page the user can download a self-contained offline file
   (`@workwrapped/export`) containing only the slides they selected.

## Server builds (Copilot add-on)

```
start_generation ──► period check ──► consent pre-flight (OBO for every scope the run reads)
        │                                   └─ missing ─► #/connect?scopes=<exactly the missing ones>, nothing starts
        ▼
JobManager (one active build per tid:oid) ──► queued ──► connecting ──► acquiring ──► analysing ──► saving ──► complete
        │                                                                                     └──► failed / cancelled
        ▼
createJobRunner: per-build OBO token provider (renewable) ──► runPipeline (builtOn "server") ──► ledger.saveReport (OneDrive)
```

* **Job states**: `queued` (waiting for a free slot), `connecting`, `acquiring`, `analysing`, `saving`,
  then `complete` (with the report id), `failed` or `cancelled`. Failures carry a code:
  `consent_required` (with the scopes), `sign_in_expired`, `interrupted`, `cancelled` or `failed`.
  `WW_MAX_CONCURRENT_JOBS` (default 1) builds run at once per instance; more wait as `queued`.
* **What the server keeps**: job progress only: stage, percentage, a progress message, per-source
  counts, the report id and error text. Never message content, settings or tokens. Finished jobs are
  forgotten after `WW_JOB_TTL_MINUTES` (default 30). The dataset lives in memory for the build and is
  dropped when it ends; the story goes to the person's own OneDrive.
* **Tokens**: each build exchanges the person's validated token once, on their behalf, for every scope
  the run reads plus `offline_access`, and holds the result in memory for the build only. A build that
  outlives the access token renews it from that exchange (refresh-token grant). If Entra refuses the
  renewal, the build fails with "Your sign-in expired during the build. Start again." Admin-only
  permissions (Teams channel posts) are never asked for up front; without them that source is "denied".
* **Consent**: `#/connect?scopes=Mail.ReadBasic%20Chat.Read` in the web app shows Microsoft's consent
  screen for exactly the listed permissions (only ones WorkWrapped uses), then "Done. Go back to
  Copilot and ask again."
* **Organisation tier** (`WW_JOB_TABLE_URL`): job progress is written through to Azure Table storage
  (REST over `fetch`, managed-identity token for `https://storage.azure.com/`), one row per person keyed
  by a hash of `tid:oid`. Any instance answers a progress check; a build runs, and holds its token, only
  on the instance that took it, which writes progress at least every 30 s. A build silent for two
  minutes lost its instance (restart or scale-in) and is reported as "That build was interrupted. Start
  again." `WW_MAX_CONCURRENT_JOBS_TOTAL` limits builds across instances; over it a build waits as
  `queued` and re-checks every 15 s. Cancelling works on the instance running the build.
* `WW_ALLOW_DEMO=true` builds the synthetic sample year instead of reading Microsoft 365 (development).
* `WW_SERVER_BUILDS=off` keeps today's link-out and leaves the build tools out (the hosted variant).

## Auth and isolation

* Every tool resolves the caller server-side; no tool accepts a user id. Handlers only read data via
  `store.forUser(identity)`, so cross-user access is structurally impossible (tests cover it).
* **Production (`WW_AUTH=entra`)**: `requireBearerAuth` (MCP SDK) + jose verification against the
  tenant JWKS: RS256 signature, issuer (v1 or v2) of an allowed `tid`, `aud` ∈ `WW_ENTRA_AUDIENCES`,
  expiry, `scp` contains `access_as_user` (app-only tokens rejected), optional `azp`/`appid`
  allow-list. 401 responses carry `WWW-Authenticate: Bearer … resource_metadata=…`; protected-resource
  metadata is served at `/.well-known/oauth-protected-resource[/mcp]`. User = `oid`.
* **Ledger**: `WW_STORE=onedrive` wraps `@workwrapped/graph` `OneDriveLedgerStore` with an
  on-behalf-of token (jwt-bearer grant to the v2 token endpoint, cached per assertion+scopes, 20 s
  timeout; Entra codes 65001/65004/50076/50079 become a consent prompt). The server keeps no copy of
  user data.
* **No client secret**: the server proves its identity for on-behalf-of with a user-assigned managed
  identity registered as a federated credential on the app registration
  (`WW_MANAGED_IDENTITY_CLIENT_ID`): it asks the platform's identity endpoint for a token for
  `api://AzureADTokenExchange` and sends it as `client_assertion`. `WW_ENTRA_CLIENT_SECRET` is a
  local-development fallback only; when both are set the managed identity wins. Startup logs and
  `/healthz` name the credential kind, never its value.
* Rejected tokens are logged with routing claims only (`tid`, `aud`, `iss`, `azp`, `scp`), never the
  token, the user's id or name.
* **Dev (`WW_AUTH=dev`)**: fixed dev user, file store under `apps/mcp-server/.data/<userId>/` (ids
  sanitised), demo report from synthetic data (`demo-data`+`analytics` → `fixtures/demo-report.json` →
  wrapped-ui sample slides → built-in minimal report).
* **Export links**: HMAC-SHA256, default TTL 15 min. The key is `WW_LINK_SECRET` (≥ 32 chars) when set;
  otherwise, with `entra`, 32 random bytes the server writes once to `WW_LINK_SECRET_FILE` (default
  `/home/data/link-secret`, mode 0600, persistent and shared on App Service) and reuses, so links survive
  restarts, redeploys and tier changes. Templates never set the key.
  payload = report id, selected slides, nonce, expiry and a keyed hash of the user (no personal data).
  `POST /api/export/verify {token}` (same auth) lets the web app check it for the signed-in user.
* CORS allows only `WW_ALLOWED_ORIGINS` (default: `WW_WEB_ORIGIN` + Copilot widget origin; loopback in
  dev). Requests with any other `Origin` get 403. Host-header validation guards against DNS rebinding.

### Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| `WW_AUTH` | `dev` | `entra` in production |
| `WW_HOST` / `WW_PORT` | `127.0.0.1` / `3978` | use `0.0.0.0` in a container |
| `WW_PUBLIC_URL` | `http://localhost:<port>` | public base URL (metadata, widget origin) |
| `WW_ALLOWED_HOSTS` | localhost, or public host | Host-header allow-list (add tunnel host) |
| `WW_WEB_ORIGIN` | `http://localhost:5173` | web app for deep links |
| `WW_ALLOWED_ORIGINS` | web origin + Copilot widget origin | CORS allow-list |
| `WW_LINK_SECRET` / `WW_LINK_TTL_SECONDS` | dev secret / `900` | ≥ 32 chars when set; unset with `entra` = key file |
| `WW_LINK_SECRET_FILE` | `/home/data/link-secret` | export-link key created once when `WW_LINK_SECRET` is unset |
| `WW_WEB_ROOT` | `../web` beside the bundle, else `apps/web/dist` | built web app served at `/` (with `/config.json`) |
| `WW_COPILOT_ADDON` / `WW_MCP_AUTH_CONFIG_ID` | `off` / – | `/teams-app.zip` includes the Copilot agent only when the add-on is on and the single sign-on registration id is set |
| `WW_CONTACT_EMAIL` | – | contact address in the Copilot plugin manifest (optional) |
| `WW_WEB_CLIENT_ID` | `WW_ENTRA_CLIENT_ID` | the web app's sign-in client in `/config.json` (one registration does both by default) |
| `WW_STORE` / `WW_DATA_DIR` | `file` (dev), `onedrive` (entra) / `.data` | `memory` for tests |
| `WW_ALLOW_DEMO` | `true` in dev | enables `generate_wrapped source=demo`; server builds use the sample year |
| `WW_ENTRA_TENANT_ID`, `WW_ENTRA_CLIENT_ID` | – | API app registration |
| `WW_MANAGED_IDENTITY_CLIENT_ID` | – | user-assigned managed identity: the on-behalf-of credential (federated) and, on Organisation, Table storage access |
| `WW_ENTRA_CLIENT_SECRET` | – | local development only; ignored when a managed identity is set |
| `WW_SERVER_BUILDS` | `on` | `off`: no server builds, link-out to the web app |
| `WW_MAX_CONCURRENT_JOBS` / `WW_JOB_TTL_MINUTES` | `1` / `30` | builds at once per instance / how long finished job state is kept |
| `WW_JOB_TABLE_URL` | – | Organisation tier: `https://<account>.table.core.windows.net/<table>` for build progress |
| `WW_MAX_CONCURRENT_JOBS_TOTAL` | – | builds at once across all instances (needs `WW_JOB_TABLE_URL`) |
| `WW_ENTRA_AUDIENCES` | `api://<clientId>,<clientId>` | add the Copilot SSO Application ID URI |
| `WW_ENTRA_ALLOWED_TENANTS` / `WW_ENTRA_REQUIRED_SCOPE` | home tenant / `access_as_user` | |
| `WW_ENTRA_ALLOWED_CLIENT_APPS` | any | e.g. Copilot token store + Copilot Studio connector app |
| `WW_GRAPH_SCOPES` | `https://graph.microsoft.com/Files.ReadWrite` | OBO scopes for the ledger (same `/WorkWrapped` folder the web app writes) |

## Run locally

```powershell
pnpm --filter @workwrapped/mcp-server build:app   # dist/app/player.html
pnpm --filter @workwrapped/mcp-server start       # http://127.0.0.1:3978/mcp (dev auth, file store)
pnpm --filter @workwrapped/mcp-server dev:host    # local MCP Apps host: http://localhost:5180
```

The dev host renders the `ui://` resource in a sandboxed iframe through ext-apps' `AppBridge`
(tool input/result, `tools/call` proxy, open-link, fullscreen, theme toggle) — the quickest way to see
the player without Copilot. Append `?startAt=top-projects` to start on a scene, or `?fresh` to skip the
demo story and see the setup view (server builds against the sample year). Other options:
`npx @modelcontextprotocol/inspector` against `http://127.0.0.1:3978/mcp` (transport: Streamable HTTP).

Portable export: `pnpm --filter @workwrapped/export build:template` then `build:sample` writes
`packages/export/dist/sample-wrapped.html` from wrapped-ui's sample slides.

Checks: `npx vitest run apps/mcp-server packages/export`; `npx tsc --noEmit -p apps/mcp-server/tsconfig.json`
(server) and `-p apps/mcp-server/tsconfig.app.json` (view + dev host); `-p packages/export/tsconfig.json`
and `-p packages/export/tsconfig.template.json`. Both Vite builds fall back to a minimal text player if
`@workwrapped/wrapped-ui` is incomplete (`WW_UI_FALLBACK=1` forces it). The embedded player needs
≥ 560 px of height, so the inline widget is 560–640 px tall.

### Dev tunnel to Copilot (development tenant only)

```powershell
devtunnel user login
devtunnel create --allow-anonymous
devtunnel port create -p 3978
devtunnel host            # note https://<id>-3978.<region>.devtunnels.ms
$env:WW_PUBLIC_URL="https://<id>-3978.<region>.devtunnels.ms"
$env:WW_ALLOWED_HOSTS="<id>-3978.<region>.devtunnels.ms,localhost,127.0.0.1"
pnpm --filter @workwrapped/mcp-server start
```

`--allow-anonymous` only opens the tunnel; it is not application auth. In `dev` auth mode every caller
is the dev user and only synthetic data exists — never point a dev-mode server at real data, and switch
to `WW_AUTH=entra` before connecting a real tenant.

## Connect from Microsoft 365 Copilot (declarative agent)

1. Agents Toolkit / Work IQ Dev Tools → Declarative agent → Add action → **Start with an MCP server** →
   `https://<host>/mcp`. Dynamic tool discovery picks up all tools (incl. the MCP App).
2. Auth: **Microsoft Entra SSO** (client id of the API app) for production; **None** only for a dev
   tunnel. With SSO, add the generated Application ID URI to the app's `identifierUris` and to
   `WW_ENTRA_AUDIENCES`, add redirect `https://teams.microsoft.com/api/platform/v1.0/oAuthConsentRedirect`
   (Web), and authorise client `ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b`.
3. Sideload, open https://m365.cloud.microsoft/chat, pick the agent, ask "show me my WorkWrapped".
   `-developer on` shows tool calls if the widget doesn't appear.

## Connect from Copilot Studio (OAuth 2.0, manual)

1. **API app** (`WorkWrapped MCP API`): Expose an API → `api://<api-client-id>`, scope `access_as_user`;
   for OBO add a federated credential for the server's user-assigned managed identity (a client secret
   only for local development) and the delegated Graph permissions the server reads, grant consent.
2. **Connector client app** (`WorkWrapped Copilot Studio`): Web platform, client secret, API
   permission `api://<api-client-id>/access_as_user` (grant consent).
3. Copilot Studio → agent → **Tools → Add a tool → New tool → Model Context Protocol**: name
   "WorkWrapped", a clear description (the orchestrator uses it), URL `https://<host>/mcp`.
4. Authentication **OAuth 2.0 → Manual** (Entra ID has no dynamic client registration):
   Client ID/secret of the connector app; Authorization URL
   `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/authorize`; Token URL template and Refresh URL
   `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`; Scopes
   `api://<api-client-id>/access_as_user offline_access`.
5. Create, copy the **callback URL** into the connector app's Web redirect URIs, then **Create a new
   connection** → sign in → **Add to agent**. Generative orchestration must be on.
6. Optionally set `WW_ENTRA_ALLOWED_CLIENT_APPS` to the connector app id (and the token store id).
7. Test in Microsoft Copilot or the Copilot Studio preview chat (MCP Apps aren't rendered in Teams or
   web chat; users there get the text + deep link).

## Hosting and cost

MCP hosting cost and model consumption are **separate bills**. The server makes no LLM calls; it costs
only compute/egress. The model cost is whatever the hosting agent platform charges for orchestration
and tool calls, and grows with the size of `content`/`structuredContent` (which is why bulk slide
data rides in `_meta`).

| Option | Fit | Cost model |
| --- | --- | --- |
| **Azure App Service (Linux)**: what `infra/main.bicep` deploys (button or `deploy/deploy.ps1`) | Simple, managed TLS, health checks; runs from the release package, same origin as the web app | Free (F1) costs nothing (60 CPU minutes a day, sleeps when idle, so the first call after a quiet spell is slow). Team (B1) is always on; Organisation (P0v3) autoscales 1-3 instances. See [deployment](deployment.md#tiers-and-what-they-cost). |
| Azure Container Apps (consumption) | Stateless HTTP container, scale to zero | Per-second vCPU/GiB + requests with a monthly free grant per subscription; needs a container image (not provided). |
| Azure Functions / other serverless | Possible (stateless) | Per-execution; not validated for this server |

Model consumption: Copilot Studio bills agent features in Copilot Credits (e.g. agent action 5,
generative answer 2, tenant graph grounding 10); for users licensed for Microsoft 365 Copilot using the
agent under their own identity these are **no charge** (fair use). Other users are metered.
[Billing rates](https://learn.microsoft.com/microsoft-copilot-studio/requirements-messages-management) ·
[Container Apps billing](https://learn.microsoft.com/azure/container-apps/billing)

## Known gaps

* `@azure/msal-node` isn't a dependency of the server; OBO and the refresh-token renewal are the
  equivalent raw token requests.
* `#/connect` grants consent through the web app's own registration; the on-behalf-of exchange is made
  by the API registration. Until the deployment (Part 4) makes them one registration, or lists the web
  app in the API's `knownClientApplications`, consent may have to be granted by an administrator.
* A build on another instance can't be cancelled from this one (the reply says so).
* OneDrive preference storage depends on `OneDriveLedgerStore` exposing `loadPreferences`/`savePreferences`.
* Web-app routes `#/report/:id`, `#/generate`, `#/export/:id?t=`, `#/settings` and the export-token check
  (`POST /api/export/verify`) must be implemented by `apps/web`.
* Not yet tested in a live Copilot tenant (no deployment in this phase); verified with the SDK client,
  HTTP tests and the local AppBridge host.
* No rate limiting in-process (put Azure Front Door/APIM or `express-rate-limit` in front).
