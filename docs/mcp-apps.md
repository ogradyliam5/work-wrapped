# WorkWrapped inside Microsoft 365 Copilot (MCP Apps)

WorkWrapped ships an MCP server (`apps/mcp-server`) whose `open_wrapped` tool renders the animated
WorkWrapped story **inside** the Copilot conversation as an MCP App, instead of only returning a
hyperlink. Every tool also returns plain text plus a deep link, so hosts without MCP Apps still work.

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
| `delete_my_data` | Delete one report or everything incl. preferences; requires `confirm: true` | destructive |
| `get_research_pack` | Bounded premium-research input (≤ 8 candidates + evidence + patch contract); refuses when premium research was already applied | read-only |
| `submit_research_result` | Validates (`validatePatch`) and applies an `IntelligencePatch` from the Premium agent or Cowork; one premium provider per report; rejected patches change nothing | write |
| `generate_wrapped` | `m365` (default): deep link to generate in the browser under the user's own identity. `demo`: synthetic report (only when `WW_ALLOW_DEMO`) | write |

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
  calling client and a new Application ID URI becomes a token audience; when OBO needs consent the
  server should answer **401** so Copilot re-prompts (implemented for `WW_STORE=onedrive`).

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

## Auth and isolation

* Every tool resolves the caller server-side; no tool accepts a user id. Handlers only read data via
  `store.forUser(identity)`, so cross-user access is structurally impossible (tests cover it).
* **Production (`WW_AUTH=entra`)**: `requireBearerAuth` (MCP SDK) + jose verification against the
  tenant JWKS: RS256 signature, issuer (v1 or v2) of an allowed `tid`, `aud` ∈ `WW_ENTRA_AUDIENCES`,
  expiry, `scp` contains `access_as_user` (app-only tokens rejected), optional `azp`/`appid`
  allow-list. 401 responses carry `WWW-Authenticate: Bearer … resource_metadata=…`; protected-resource
  metadata is served at `/.well-known/oauth-protected-resource[/mcp]`. User = `oid`.
* **Ledger**: `WW_STORE=onedrive` wraps `@workwrapped/graph` `OneDriveLedgerStore` with an
  on-behalf-of token (jwt-bearer grant to the v2 token endpoint, cached per assertion+scopes). The
  server keeps no copy of user data.
* **Dev (`WW_AUTH=dev`)**: fixed dev user, file store under `apps/mcp-server/.data/<userId>/` (ids
  sanitised), demo report from synthetic data (`demo-data`+`analytics` → `fixtures/demo-report.json` →
  wrapped-ui sample slides → built-in minimal report).
* **Export links**: HMAC-SHA256 (`WW_LINK_SECRET`, ≥ 32 chars in production), default TTL 15 min,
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
| `WW_LINK_SECRET` / `WW_LINK_TTL_SECONDS` | dev secret / `900` | required (≥ 32 chars) for `entra` |
| `WW_STORE` / `WW_DATA_DIR` | `file` (dev), `onedrive` (entra) / `.data` | `memory` for tests |
| `WW_ALLOW_DEMO` | `true` in dev | enables `generate_wrapped source=demo` |
| `WW_ENTRA_TENANT_ID`, `WW_ENTRA_CLIENT_ID`, `WW_ENTRA_CLIENT_SECRET` | – | API app registration; secret only for OBO |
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
the player without Copilot. Append `?startAt=top-projects` to start on a scene. Other options:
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
   for OBO add a client secret and delegated Graph permission(s) from `WW_GRAPH_SCOPES`, grant consent.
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
| **Azure App Service (Linux)**: what `deploy/deploy.ps1` uses | Simple, managed TLS, health checks; zip deploy of the bundled server | F1 is free (60 CPU minutes a day, sleeps when idle, so the first call after a quiet spell is slow). Choose B1 or higher (`-Sku B1`) for always-on use by many staff. |
| Azure Container Apps (consumption) | Stateless HTTP container, scale to zero | Per-second vCPU/GiB + requests with a monthly free grant per subscription; needs a container image (not provided). |
| Azure Functions / other serverless | Possible (stateless) | Per-execution; not validated for this server |

Model consumption: Copilot Studio bills agent features in Copilot Credits (e.g. agent action 5,
generative answer 2, tenant graph grounding 10); for users licensed for Microsoft 365 Copilot using the
agent under their own identity these are **no charge** (fair use). Other users are metered.
[Billing rates](https://learn.microsoft.com/microsoft-copilot-studio/requirements-messages-management) ·
[Container Apps billing](https://learn.microsoft.com/azure/container-apps/billing)

## Known gaps

* `@azure/msal-node` isn't a dependency of the server; OBO is the equivalent raw token request.
* OneDrive preference storage depends on `OneDriveLedgerStore` exposing `loadPreferences`/`savePreferences`.
* Web-app routes `#/report/:id`, `#/generate`, `#/export/:id?t=`, `#/settings` and the export-token check
  (`POST /api/export/verify`) must be implemented by `apps/web`.
* Not yet tested in a live Copilot tenant (no deployment in this phase); verified with the SDK client,
  HTTP tests and the local AppBridge host.
* No rate limiting in-process (put Azure Front Door/APIM or `express-rate-limit` in front).
