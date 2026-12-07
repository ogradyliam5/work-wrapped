#requires -Version 7.0
<#
.SYNOPSIS
  Idempotently creates or updates the least-privilege Microsoft Entra app registrations for WorkWrapped.

.DESCRIPTION
  *** REVIEW BEFORE RUNNING. This script changes your Microsoft Entra tenant. ***
  Requires: Azure CLI (az) signed in to the target tenant (az login --tenant <id> --allow-no-subscriptions)
  as a user with Application Administrator (or Cloud Application Administrator) rights, or as a user who may
  register applications and already owns the apps.
  It never grants admin consent - it prints the admin-consent URLs for an administrator to review
  (see docs/deployment.md).

  Re-running converges each app to the desired state (apps are found by display name; scope ids are reused).
  deploy/deploy.ps1 calls this script with -NoEnvFile -PassThru: nothing is written to disk and the ids (and
  a new OBO secret, only when asked for) are returned to the caller instead of printed.

  Apps (display names get -AppNameSuffix appended, e.g. "WorkWrapped Web (staging)"):
    1. "WorkWrapped Web"  - SPA public client. Delegated Microsoft Graph scopes for acquisition (per source),
                            Retrieval API (Files.Read.All + Sites.Read.All), OneDrive ledger (Files.ReadWrite),
                            optional Copilot Chat API scopes, and access_as_user on the API (export-link check).
    2. "WorkWrapped API"  - The MCP server's resource app. Exposes delegated scope access_as_user; confidential
                            client for on-behalf-of (OBO) to Graph Files.ReadWrite (ledger). Optional Copilot
                            declarative-agent SSO wiring and optional notification outbox (Sites.Selected).
    3. "WorkWrapped Copilot Connector" (optional, default on) - confidential web client used by the Copilot
                            Studio MCP connector (OAuth 2.0 manual) to obtain access_as_user tokens for users.

  Run on its own, it writes client ids (and, with -CreateSecrets, secrets) to a gitignored .env.local file.

.EXAMPLE
  ./scripts/register-entra-apps.ps1 -TenantId <tenant-id> -WebHost wrapped.contoso.com -McpServerUrl https://ww-mcp.contoso.com/mcp

.EXAMPLE
  # As deploy/deploy.ps1 calls it: no file output, result object returned
  $ids = ./scripts/register-entra-apps.ps1 -TenantId <tenant-id> -WebHost wrapped.contoso.com -NoEnvFile -PassThru -Quiet
#>
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingWriteHost', '', Justification = 'Console output for the administrator running it')]
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSShouldProcess', '', Justification = 'Test-ShouldProcess forwards to the script-level PSCmdlet')]
[CmdletBinding(SupportsShouldProcess)]
param(
  [Parameter(Mandatory)] [string] $TenantId,
  # Public host of the web app (no scheme), e.g. workwrapped.contoso.com
  [Parameter(Mandatory)] [string] $WebHost,
  # Other hosts the same web app is served from (e.g. the Static Web Apps default host when -WebHost is a custom domain)
  [string[]] $AdditionalWebHosts = @(),
  # Public MCP endpoint, e.g. https://ww-mcp.contoso.com/mcp (used for docs/output only)
  [string] $McpServerUrl = "",
  [string[]] $DevRedirectUris = @("http://localhost:5173/redirect.html"),
  # Teams channel messages source (ChannelMessage.Read.All - admin consent required)
  [switch] $IncludeTeamsChannels,
  # Meeting transcripts source (OnlineMeetingTranscript.Read.All - admin consent required)
  [switch] $IncludeTranscripts,
  # Metadata-only deployments: omit Mail.Read (snippets) and keep Mail.ReadBasic only
  [switch] $MetadataOnly,
  # Microsoft 365 Copilot Chat API (beta): requires ALL of Sites.Read.All, Mail.Read, People.Read.All,
  # OnlineMeetingTranscript.Read.All, Chat.Read, ChannelMessage.Read.All, ExternalItem.Read.All (4 need admin consent)
  [switch] $EnableCopilotChatApi,
  # Use Files.ReadWrite.AppFolder (delegated, preview for work accounts - unverified) instead of Files.ReadWrite for OBO
  [switch] $UseAppFolder,
  [bool] $CreateConnectorClient = $true,
  # Redirect (callback) URI shown by the Copilot Studio MCP wizard / custom connector
  [string] $ConnectorRedirectUri = "https://global.consent.azure-apim.net/redirect",
  # Application ID URI of the Entra SSO auth config created for the declarative agent (Teams Developer Portal / Agents Toolkit)
  [string] $CopilotSsoApplicationIdUri = "",
  # Grant the API an application permission Sites.Selected for the WW Notifications outbox (admin consent + per-site grant)
  [switch] $EnableNotificationOutbox,
  # Create client secrets (API for OBO; connector client) and write them to the env file
  [switch] $CreateSecrets,
  # Create only the API (OBO) secret. Each call appends a new secret; old ones stay until you remove them.
  [switch] $CreateApiSecret,
  # Create only the connector client secret
  [switch] $CreateConnectorSecret,
  # Appended to every display name, e.g. " (staging)", so several deployments can share a tenant
  [string] $AppNameSuffix = "",
  [string] $EnvFile = (Join-Path (Join-Path $PSScriptRoot "..") ".env.local"),
  # Don't write the env file (deploy/deploy.ps1 uses this: secrets never touch the disk)
  [switch] $NoEnvFile,
  # Return a result object (ids, consent URLs and any newly created secrets) to the caller
  [switch] $PassThru,
  # Don't print the admin-consent summary (the caller prints its own)
  [switch] $Quiet
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$script:Cmdlet = $PSCmdlet
function Test-ShouldProcess([string] $Target, [string] $Action) { return $script:Cmdlet.ShouldProcess($Target, $Action) }

$GraphAppId = "00000003-0000-0000-c000-000000000000"
$CopilotTokenStoreClientId = "ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b"   # Microsoft Enterprise token store (Copilot SSO)
$PlannedId = "00000000-0000-0000-0000-000000000000"                    # stands in for an app that -WhatIf would create

$WebHost = $WebHost.Trim() -replace '^https?://', '' -replace '/.*$', ''
$AdditionalWebHosts = @($AdditionalWebHosts | ForEach-Object { $_.Trim() -replace '^https?://', '' -replace '/.*$', '' } | Where-Object { $_ -and $_ -ne $WebHost } | Select-Object -Unique)
if ($CreateSecrets) { $CreateApiSecret = $true; $CreateConnectorSecret = $true }

# Simple (non-advanced) function on purpose: tokens such as --display-name land in $args unparsed.
function Invoke-Az {
  $azArgs = @($args)
  $out = & az @azArgs --only-show-errors -o json
  if ($LASTEXITCODE -ne 0) { throw "az $($azArgs -join ' ') failed ($LASTEXITCODE)" }
  if ([string]::IsNullOrWhiteSpace(($out -join ""))) { return $null }
  return ($out -join "`n") | ConvertFrom-Json -Depth 50
}

function Invoke-GraphPatch {
  param([string] $ObjectId, [hashtable] $Body)
  if (-not $ObjectId -or $ObjectId -eq $PlannedId) {
    Test-ShouldProcess -Target "new application" -Action "Configure $($Body.Keys -join ', ')" | Out-Null
    return
  }
  if (-not (Test-ShouldProcess -Target "application $ObjectId" -Action "PATCH $($Body.Keys -join ', ')")) { return }
  # Temp file for the request body (-WhatIf:$false: it is local scratch, not a tenant change).
  $tmp = New-TemporaryFile -WhatIf:$false
  try {
    $Body | ConvertTo-Json -Depth 20 | Set-Content -Path $tmp -Encoding utf8NoBOM -WhatIf:$false
    & az rest --method PATCH --uri "https://graph.microsoft.com/v1.0/applications/$ObjectId" `
      --headers "Content-Type=application/json" --body "@$tmp" --only-show-errors | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "PATCH application $ObjectId failed" }
  } finally { Remove-Item $tmp -ErrorAction SilentlyContinue -WhatIf:$false }
}

function Get-OrCreateApp {
  param([string] $DisplayName, [string] $Audience = "AzureADMyOrg")
  $existing = @(Invoke-Az ad app list --display-name $DisplayName --query "[?displayName=='$DisplayName']")
  if ($existing.Count -gt 1) { throw "More than one app named '$DisplayName' - resolve manually." }
  if ($existing.Count -eq 1) { Write-Host "Found   '$DisplayName' ($($existing[0].appId))"; return $existing[0] }
  if (-not (Test-ShouldProcess -Target $DisplayName -Action "Create app registration")) {
    # -WhatIf: carry on with a stand-in so the rest of the plan can be shown.
    return [pscustomobject]@{ appId = $PlannedId; id = $PlannedId; api = $null; planned = $true }
  }
  $app = Invoke-Az ad app create --display-name $DisplayName --sign-in-audience $Audience
  Write-Host "Created '$DisplayName' ($($app.appId))"
  return $app
}

function Confirm-ServicePrincipal {
  param([string] $AppId)
  if ($AppId -eq $PlannedId) { Test-ShouldProcess -Target "new application" -Action "Create service principal" | Out-Null; return }
  $sp = @(Invoke-Az ad sp list --filter "appId eq '$AppId'")
  if ($sp.Count -eq 0 -and (Test-ShouldProcess -Target $AppId -Action "Create service principal")) {
    Invoke-Az ad sp create --id $AppId | Out-Null
  }
}

# --- Resolve Microsoft Graph permission ids by name (no hard-coded GUIDs) -------------------------
$graphSp = Invoke-Az ad sp show --id $GraphAppId
function Get-GraphScope([string] $Name) {
  $s = $graphSp.oauth2PermissionScopes | Where-Object value -eq $Name
  if (-not $s) { throw "Graph delegated permission '$Name' not found" }
  @{ id = $s.id; type = "Scope" }
}
function Get-GraphRole([string] $Name) {
  $r = $graphSp.appRoles | Where-Object value -eq $Name
  if (-not $r) { throw "Graph application permission '$Name' not found" }
  @{ id = $r.id; type = "Role" }
}

$account = Invoke-Az account show
if ($account.tenantId -ne $TenantId) { throw "az is signed in to tenant $($account.tenantId), expected $TenantId. Run: az login --tenant $TenantId --allow-no-subscriptions" }

# ================================================================================================
# 1. WorkWrapped API (resource + OBO)
# ================================================================================================
$apiName = "WorkWrapped API$AppNameSuffix"
$api = Get-OrCreateApp -DisplayName $apiName
$apiAppId = $api.appId
$apiObjectId = $api.id

$existingScope = $null
if ($api.PSObject.Properties["api"] -and $api.api -and $api.api.oauth2PermissionScopes) {
  $existingScope = $api.api.oauth2PermissionScopes | Where-Object value -eq "access_as_user"
}
$scopeId = if ($existingScope) { $existingScope.id } else { [guid]::NewGuid().ToString() }

$identifierUris = @("api://$apiAppId")
if ($CopilotSsoApplicationIdUri) { $identifierUris += $CopilotSsoApplicationIdUri }

$oboGraphScope = if ($UseAppFolder) { "Files.ReadWrite.AppFolder" } else { "Files.ReadWrite" }
$apiGraphAccess = @( (Get-GraphScope "User.Read"), (Get-GraphScope $oboGraphScope), (Get-GraphScope "offline_access") )
if ($EnableNotificationOutbox) { $apiGraphAccess += (Get-GraphRole "Sites.Selected") }

$apiWebRedirects = @()
if ($CopilotSsoApplicationIdUri) { $apiWebRedirects += "https://teams.microsoft.com/api/platform/v1.0/oAuthConsentRedirect" }

# Scope first (pre-authorisation must reference an existing scope id).
Invoke-GraphPatch -ObjectId $apiObjectId -Body @{
  identifierUris = $identifierUris
  signInAudience = "AzureADMyOrg"
  api = @{
    requestedAccessTokenVersion = 2
    oauth2PermissionScopes = @(@{
      id = $scopeId
      value = "access_as_user"
      type = "User"
      isEnabled = $true
      adminConsentDisplayName = "Access WorkWrapped as the signed-in user"
      adminConsentDescription = "Lets the app read and update the signed-in user's own WorkWrapped report on their behalf."
      userConsentDisplayName = "Access your WorkWrapped"
      userConsentDescription = "Lets the app read and update your own WorkWrapped report on your behalf."
    })
  }
  requiredResourceAccess = @(@{ resourceAppId = $GraphAppId; resourceAccess = $apiGraphAccess })
  web = @{ redirectUris = $apiWebRedirects }
}
Confirm-ServicePrincipal -AppId $apiAppId

# ================================================================================================
# 2. WorkWrapped Web (SPA)
# ================================================================================================
$webName = "WorkWrapped Web$AppNameSuffix"
$web = Get-OrCreateApp -DisplayName $webName
$webAppId = $web.appId

$webScopes = [System.Collections.Generic.List[string]]::new()
"User.Read", "MailboxSettings.Read", "Mail.ReadBasic", "Calendars.Read", "Chat.Read",
"Files.Read.All", "Sites.Read.All", "Files.ReadWrite", "Tasks.Read", "openid", "profile", "offline_access" |
  ForEach-Object { $webScopes.Add($_) }
if (-not $MetadataOnly) { $webScopes.Add("Mail.Read") }
if ($IncludeTeamsChannels) { $webScopes.Add("ChannelMessage.Read.All") }
if ($IncludeTranscripts) { $webScopes.Add("OnlineMeetingTranscript.Read.All") }
if ($EnableCopilotChatApi) {
  "Sites.Read.All", "Mail.Read", "People.Read.All", "OnlineMeetingTranscript.Read.All", "Chat.Read",
  "ChannelMessage.Read.All", "ExternalItem.Read.All" | ForEach-Object { $webScopes.Add($_) }
}
$webGraphAccess = @($webScopes | Select-Object -Unique | ForEach-Object { Get-GraphScope $_ })

# redirect.html runs the MSAL 5 redirect bridge for popups and silent renewal (apps/web/src/redirect.ts).
# brk-multihub://<host>: Nested App Authentication when the web app runs as a Teams/Outlook/Microsoft 365 tab.
$spaRedirects = [System.Collections.Generic.List[string]]::new()
foreach ($h in @($WebHost) + $AdditionalWebHosts) { $spaRedirects.Add("https://$h/redirect.html") }
foreach ($u in $DevRedirectUris) { $spaRedirects.Add($u) }
foreach ($h in @($WebHost) + $AdditionalWebHosts) { $spaRedirects.Add("brk-multihub://$h") }

# The web app also calls the MCP server (POST /api/export/verify) with an access_as_user token.
$webRequired = @(@{ resourceAppId = $GraphAppId; resourceAccess = $webGraphAccess })
if ($apiAppId -ne $PlannedId) { $webRequired += @{ resourceAppId = $apiAppId; resourceAccess = @(@{ id = $scopeId; type = "Scope" }) } }

Invoke-GraphPatch -ObjectId $web.id -Body @{
  signInAudience = "AzureADMyOrg"
  isFallbackPublicClient = $false
  spa = @{ redirectUris = @($spaRedirects | Select-Object -Unique) }
  requiredResourceAccess = $webRequired
}
Confirm-ServicePrincipal -AppId $webAppId

# ================================================================================================
# 3. WorkWrapped Copilot Connector (Copilot Studio MCP connector, OAuth 2.0 manual)
# ================================================================================================
$connectorAppId = ""
$connectorName = "WorkWrapped Copilot Connector$AppNameSuffix"
if ($CreateConnectorClient) {
  $conn = Get-OrCreateApp -DisplayName $connectorName
  $connectorAppId = $conn.appId
  Invoke-GraphPatch -ObjectId $conn.id -Body @{
    signInAudience = "AzureADMyOrg"
    web = @{ redirectUris = @($ConnectorRedirectUri) }
    requiredResourceAccess = @(
      @{ resourceAppId = $apiAppId; resourceAccess = @(@{ id = $scopeId; type = "Scope" }) },
      @{ resourceAppId = $GraphAppId; resourceAccess = @((Get-GraphScope "offline_access"), (Get-GraphScope "openid")) }
    )
  }
  Confirm-ServicePrincipal -AppId $connectorAppId
}

# --- Pre-authorise known clients for access_as_user (no per-user consent prompt for these) --------
$preAuth = @()
if ($webAppId -and $webAppId -ne $PlannedId) { $preAuth += @{ appId = $webAppId; delegatedPermissionIds = @($scopeId) } }
if ($connectorAppId -and $connectorAppId -ne $PlannedId) { $preAuth += @{ appId = $connectorAppId; delegatedPermissionIds = @($scopeId) } }
if ($CopilotSsoApplicationIdUri) { $preAuth += @{ appId = $CopilotTokenStoreClientId; delegatedPermissionIds = @($scopeId) } }
if ($apiAppId -ne $PlannedId) {
  $apiNow = Invoke-Az ad app show --id $apiAppId
  # @(...) around the whole if: a bare `if` would unroll a one-scope array into an object, which Graph rejects.
  $scopesNow = @(if ($apiNow.api -and $apiNow.api.oauth2PermissionScopes) { $apiNow.api.oauth2PermissionScopes })
  if ($scopesNow.Count -gt 0) {
    Invoke-GraphPatch -ObjectId $apiObjectId -Body @{
      api = @{
        requestedAccessTokenVersion = 2
        oauth2PermissionScopes = $scopesNow
        preAuthorizedApplications = $preAuth
      }
    }
  } else {
    # Only possible under -WhatIf: the scope PATCH above was not applied.
    Test-ShouldProcess -Target "application $apiObjectId" -Action "PATCH api.preAuthorizedApplications" | Out-Null
  }
} else {
  Invoke-GraphPatch -ObjectId $apiObjectId -Body @{ api = @{ preAuthorizedApplications = $preAuth } }
}

# --- Secrets (optional) ----------------------------------------------------------------------------
$apiSecret = ""; $connectorSecret = ""; $apiSecretEnd = $null
if ($CreateApiSecret -and $apiAppId -ne $PlannedId) {
  if (Test-ShouldProcess -Target $apiName -Action "Add client secret (OBO)") {
    $cred = Invoke-Az ad app credential reset --id $apiAppId --append --display-name "ww-obo-$(Get-Date -Format yyyyMMdd)" --years 1
    $apiSecret = $cred.password
    $apiSecretEnd = (Get-Date).ToUniversalTime().AddYears(1)
  }
} elseif ($CreateApiSecret) { Test-ShouldProcess -Target $apiName -Action "Add client secret (OBO)" | Out-Null }
if ($CreateConnectorSecret -and $connectorAppId -and $connectorAppId -ne $PlannedId -and (Test-ShouldProcess -Target $connectorName -Action "Add client secret")) {
  $connectorSecret = (Invoke-Az ad app credential reset --id $connectorAppId --append --display-name "ww-connector-$(Get-Date -Format yyyyMMdd)" --years 1).password
}

# --- Write .env.local (gitignored by the repo's *.local rule) ---------------------------------------
$allowedClients = @($webAppId) + @($connectorAppId | Where-Object { $_ }) + @($(if ($CopilotSsoApplicationIdUri) { $CopilotTokenStoreClientId }))
$audiences = @("api://$apiAppId", $apiAppId) + @($(if ($CopilotSsoApplicationIdUri) { $CopilotSsoApplicationIdUri }))
if (-not $NoEnvFile) {
  $lines = @(
    "# Generated by scripts/register-entra-apps.ps1 on $(Get-Date -Format o). Do not commit.",
    "# Web app (copy VITE_* into apps/web/.env.local for Vite)",
    "VITE_WW_CLIENT_ID=$webAppId",
    "VITE_WW_TENANT_ID=$TenantId",
    "VITE_WW_ENABLE_COPILOT_APIS=$($EnableCopilotChatApi.IsPresent.ToString().ToLower())",
    "VITE_WW_API_SCOPE=api://$apiAppId/access_as_user",
    "# MCP server (apps/mcp-server)",
    "WW_AUTH=entra",
    "WW_ENTRA_TENANT_ID=$TenantId",
    "WW_ENTRA_CLIENT_ID=$apiAppId",
    "WW_ENTRA_AUDIENCES=$($audiences -join ',')",
    "WW_ENTRA_REQUIRED_SCOPE=access_as_user",
    "WW_ENTRA_ALLOWED_CLIENT_APPS=$($allowedClients -join ',')",
    "WW_GRAPH_SCOPES=https://graph.microsoft.com/$oboGraphScope",
    "WW_WEB_ORIGIN=https://$WebHost",
    "WW_PUBLIC_URL=$($McpServerUrl -replace '/mcp/?$','')",
    "# Copilot Studio MCP connector placeholders (agents/copilot-studio/workwrapped/connector)",
    "WW_TENANT_ID=$TenantId",
    "WW_API_CLIENT_ID=$apiAppId",
    "WW_CONNECTOR_CLIENT_ID=$connectorAppId",
    "WW_CONNECTOR_SCOPES=api://$apiAppId/access_as_user offline_access"
  )
  if ($apiSecret) { $lines += "WW_ENTRA_CLIENT_SECRET=$apiSecret" }
  if ($connectorSecret) { $lines += "WW_CONNECTOR_CLIENT_SECRET=$connectorSecret" }
  if (Test-ShouldProcess -Target $EnvFile -Action "Write client ids") {
    $lines | Set-Content -Path $EnvFile -Encoding utf8NoBOM
    Write-Host "Wrote $EnvFile"
  }
}

# --- Admin consent (NOT performed) ------------------------------------------------------------------
$consentUrls = [ordered]@{
  web = "https://login.microsoftonline.com/$TenantId/adminconsent?client_id=$webAppId"
  api = "https://login.microsoftonline.com/$TenantId/adminconsent?client_id=$apiAppId"
}
if ($connectorAppId) { $consentUrls["connector"] = "https://login.microsoftonline.com/$TenantId/adminconsent?client_id=$connectorAppId" }
$adminOnly = @()
if ($IncludeTeamsChannels -or $EnableCopilotChatApi) { $adminOnly += "ChannelMessage.Read.All" }
if ($IncludeTranscripts -or $EnableCopilotChatApi) { $adminOnly += "OnlineMeetingTranscript.Read.All" }
if ($EnableCopilotChatApi) { $adminOnly += "People.Read.All", "ExternalItem.Read.All" }
if ($EnableNotificationOutbox) { $adminOnly += "Sites.Selected (application)" }

if (-not $Quiet) {
  Write-Host ""
  Write-Host "Admin review and consent (Cloud Application Administrator or Privileged Role Administrator):"
  Write-Host "  $webName : $($consentUrls.web)"
  Write-Host "  $apiName : $($consentUrls.api)"
  if ($connectorAppId) { Write-Host "  $connectorName : $($consentUrls.connector)" }
  if ($EnableNotificationOutbox) {
    Write-Host "  Sites.Selected also needs a per-site grant, e.g.:"
    Write-Host "    POST https://graph.microsoft.com/v1.0/sites/{site-id}/permissions  { roles:['write'], grantedToIdentities:[{application:{id:'$apiAppId',displayName:'$apiName'}}] }"
  }
  if ($adminOnly) { Write-Host "Always admin-consent-only: $($adminOnly -join ', ')." }
  Write-Host "Grant admin consent for both apps: Microsoft's default user-consent policy doesn't let users consent to mail,"
  Write-Host "calendar, chat, files, sites, tasks or mailbox-settings permissions, so without it staff see 'Need admin approval'."
}

if ($PassThru) {
  [pscustomobject]@{
    TenantId           = $TenantId
    WebClientId        = $webAppId
    ApiClientId        = $apiAppId
    ConnectorClientId  = $connectorAppId
    ApiScope           = "api://$apiAppId/access_as_user"
    WebDisplayName     = $webName
    ApiDisplayName     = $apiName
    SpaRedirectUris    = @($spaRedirects | Select-Object -Unique)
    AdminConsentUrls   = $consentUrls
    AdminOnlyScopes    = $adminOnly
    # Only set when this run created a secret. Treat as sensitive: never print or log it.
    ApiClientSecret    = $apiSecret
    ApiSecretExpiresOn = $apiSecretEnd
    ConnectorSecret    = $connectorSecret
    Planned            = ($apiAppId -eq $PlannedId -or $webAppId -eq $PlannedId)
  }
}
