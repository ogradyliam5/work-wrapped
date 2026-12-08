#requires -Version 7.2
<#
.SYNOPSIS
  Builds the WorkWrapped Teams / Microsoft 365 app package (workwrapped-teams-app.zip) for one tenant.

.DESCRIPTION
  Fills manifest.template.json with your deployment's values and zips it with the icons, ready to upload
  in the Teams admin center (Teams apps > Manage apps > Upload new app) or the Microsoft 365 admin center
  (Settings > Integrated apps > Upload custom apps).

  The package always contains a personal tab, "My Wrapped", that opens the WorkWrapped web app. Teams
  signs people in with Nested App Authentication (the web app's brk-multihub://<web host> redirect URI).

  When -McpServerUrl AND -McpAuthConfigId are given it also contains the WorkWrapped declarative agent
  for Microsoft 365 Copilot, whose MCP plugin points at your MCP server (Microsoft Entra SSO). The auth
  config id comes from the Teams Developer Portal (Tools > Microsoft Entra SSO client ID registration);
  see docs/deployment.md.

  deploy/deploy.ps1 calls this script. You can also run it on its own, for example after extracting
  workwrapped-teams-app-template.zip from a GitHub release.

  No secrets are involved: client ids and host names are not secret.

.EXAMPLE
  ./deploy/teams-app/New-TeamsAppPackage.ps1 -WebHost wrapped.contoso.com -WebClientId 00000000-0000-0000-0000-000000000000

.EXAMPLE
  ./deploy/teams-app/New-TeamsAppPackage.ps1 -WebHost wrapped.contoso.com -WebClientId <web app id> `
    -McpServerUrl https://ww-mcp.contoso.com/mcp -McpAuthConfigId <auth config id> -Version 1.0.1
#>
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingWriteHost', '', Justification = 'Console output for the person building the package')]
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSUseShouldProcessForStateChangingFunctions', '', Justification = 'New-NameBasedGuid is a pure function')]
[CmdletBinding(SupportsShouldProcess)]
param(
  # Host of the WorkWrapped web app (no scheme), e.g. wrapped.contoso.com
  [Parameter(Mandatory)] [string] $WebHost,
  # Application (client) id of the "WorkWrapped Web" app registration
  [Parameter(Mandatory)] [string] $WebClientId,
  # webApplicationInfo.resource: the Application ID URI of the API registration (default api://<WebHost>/<WebClientId>)
  [string] $WebResource,
  # Teams app id (GUID). Default: derived from -WebClientId, so it stays the same on every re-run.
  [string] $TeamsAppId,
  # Teams app version (semver). Upload a higher version to update an app already in your catalog.
  [string] $Version = "1.0.0",
  # Shown as the developer in the Teams store (max 32 characters), e.g. your organisation's name
  [string] $PublisherName = "WorkWrapped",
  [string] $WebsiteUrl,
  [string] $PrivacyUrl,
  [string] $TermsOfUseUrl,
  # Public MCP endpoint, e.g. https://ww-mcp.contoso.com/mcp (with -McpAuthConfigId adds the Copilot agent)
  [string] $McpServerUrl = "",
  # Microsoft Entra SSO registration id ("auth config id") from the Teams Developer Portal
  [string] $McpAuthConfigId = "",
  # Contact e-mail for the Copilot plugin (safety/moderation and support)
  [string] $ContactEmail = "",
  # Folder with declarativeAgent.json and ai-plugin.json templates (Agents Toolkit ${{VAR}} placeholders)
  [string] $DeclarativeAgentPath,
  [string] $OutputPath,
  # Skip the JSON Schema check (needs Node.js and the repo's devDependencies)
  [switch] $SkipSchemaValidation,
  [switch] $PassThru
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "../..") -ErrorAction SilentlyContinue
$inRepo = $repoRoot -and (Test-Path (Join-Path $repoRoot "pnpm-workspace.yaml"))
if (-not $OutputPath) {
  $OutputPath = if ($inRepo) { Join-Path $repoRoot "deploy/out/workwrapped-teams-app.zip" } else { Join-Path (Get-Location) "workwrapped-teams-app.zip" }
}
if (-not $DeclarativeAgentPath) {
  $DeclarativeAgentPath = @(
    (Join-Path $PSScriptRoot "declarative-agent"),
    $(if ($inRepo) { Join-Path $repoRoot "agents/declarative-agent/appPackage" })
  ) | Where-Object { $_ -and (Test-Path (Join-Path $_ "declarativeAgent.json")) } | Select-Object -First 1
}

$GuidPattern = '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$'
# Namespace for WorkWrapped's name-based (v5) Teams app ids. Never change it: the id must stay stable.
$TeamsAppIdNamespace = [guid]"399246d7-abd9-4082-be9d-656bd9c4fc2c"

function New-NameBasedGuid([guid] $Namespace, [string] $Name) {
  # RFC 4122 version 5 (SHA-1) UUID.
  $ns = $Namespace.ToByteArray()
  [Array]::Reverse($ns, 0, 4); [Array]::Reverse($ns, 4, 2); [Array]::Reverse($ns, 6, 2)   # to network order
  $hash = [System.Security.Cryptography.SHA1]::HashData([byte[]]($ns + [System.Text.Encoding]::UTF8.GetBytes($Name)))
  $b = $hash[0..15]
  $b[6] = ($b[6] -band 0x0f) -bor 0x50
  $b[8] = ($b[8] -band 0x3f) -bor 0x80
  [Array]::Reverse($b, 0, 4); [Array]::Reverse($b, 4, 2); [Array]::Reverse($b, 6, 2)       # back to .NET order
  return [guid]::new([byte[]]$b)
}

function Get-PngSize([string] $Path) {
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -lt 24 -or $bytes[1] -ne 0x50 -or $bytes[2] -ne 0x4E -or $bytes[3] -ne 0x47) { throw "$Path is not a PNG" }
  $w = ([int]$bytes[16] -shl 24) -bor ([int]$bytes[17] -shl 16) -bor ([int]$bytes[18] -shl 8) -bor [int]$bytes[19]
  $h = ([int]$bytes[20] -shl 24) -bor ([int]$bytes[21] -shl 16) -bor ([int]$bytes[22] -shl 8) -bor [int]$bytes[23]
  return @($w, $h)
}

function Assert-HttpsUrl([string] $Name, [string] $Url) {
  $u = $null
  if (-not [Uri]::TryCreate($Url, [UriKind]::Absolute, [ref]$u) -or $u.Scheme -ne "https") { throw "$Name must be an absolute https URL (got '$Url')." }
}

# --- Inputs ------------------------------------------------------------------------------------------
$WebHost = $WebHost.Trim().ToLowerInvariant() -replace '^https?://', '' -replace '/.*$', ''
if ($WebHost -notmatch '^[a-z0-9.-]+(:\d+)?$') { throw "-WebHost must be a host name such as wrapped.contoso.com (got '$WebHost')." }
if ($WebClientId -notmatch $GuidPattern) { throw "-WebClientId must be a GUID." }
if (-not $TeamsAppId) { $TeamsAppId = (New-NameBasedGuid $TeamsAppIdNamespace "teams-app:$($WebClientId.ToLowerInvariant())").ToString() }
if ($TeamsAppId -notmatch $GuidPattern) { throw "-TeamsAppId must be a GUID." }
if ($Version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw "-Version must be MAJOR.MINOR.PATCH, e.g. 1.0.0." }
if ($PublisherName.Length -gt 32) { throw "-PublisherName must be 32 characters or fewer." }
if (-not $WebResource) { $WebResource = "api://$WebHost/$($WebClientId.ToLowerInvariant())" }
if (-not $WebsiteUrl) { $WebsiteUrl = "https://$WebHost/" }
if (-not $PrivacyUrl) { $PrivacyUrl = "https://$WebHost/privacy.html" }
if (-not $TermsOfUseUrl) { $TermsOfUseUrl = "https://$WebHost/terms.html" }
Assert-HttpsUrl "-WebsiteUrl" $WebsiteUrl
Assert-HttpsUrl "-PrivacyUrl" $PrivacyUrl
Assert-HttpsUrl "-TermsOfUseUrl" $TermsOfUseUrl

$includeAgent = [bool]($McpServerUrl -and $McpAuthConfigId)
if (($McpServerUrl -or $McpAuthConfigId) -and -not $includeAgent) {
  Write-Warning "The Copilot agent needs both -McpServerUrl and -McpAuthConfigId; building the tab-only package."
}
if ($includeAgent) {
  Assert-HttpsUrl "-McpServerUrl" $McpServerUrl
  if (-not $DeclarativeAgentPath) { throw "Declarative agent templates not found; pass -DeclarativeAgentPath." }
}

# --- Fill the templates ---------------------------------------------------------------------------------
# JSON-escape a value for insertion between the template's quotes.
function ConvertTo-JsonString([string] $Value) { $j = $Value | ConvertTo-Json; return $j.Substring(1, $j.Length - 2) }

$values = @{
  APP_VERSION      = $Version
  TEAMS_APP_ID     = $TeamsAppId
  PUBLISHER_NAME   = $PublisherName
  WEBSITE_URL      = $WebsiteUrl
  PRIVACY_URL      = $PrivacyUrl
  TERMS_OF_USE_URL = $TermsOfUseUrl
  WEB_HOST         = $WebHost
  WEB_CLIENT_ID    = $WebClientId.ToLowerInvariant()
  WEB_RESOURCE     = $WebResource
}
$manifestText = Get-Content -Raw -Path (Join-Path $PSScriptRoot "manifest.template.json")
foreach ($k in $values.Keys) { $manifestText = $manifestText.Replace("{{$k}}", (ConvertTo-JsonString $values[$k])) }
if ($manifestText -match '\{\{[A-Z_]+\}\}') { throw "Unfilled placeholder in manifest: $($Matches[0])" }
$manifest = $manifestText | ConvertFrom-Json -AsHashtable

$staging = Join-Path ([System.IO.Path]::GetTempPath()) ("ww-teams-app-" + [guid]::NewGuid().ToString("n"))
# Private scratch folder: always written, even under -WhatIf (only the final zip is a "change").
New-Item -ItemType Directory -Path $staging -WhatIf:$false | Out-Null
try {
  foreach ($icon in "color.png", "outline.png") { Copy-Item (Join-Path $PSScriptRoot $icon) (Join-Path $staging $icon) -WhatIf:$false }
  $c = Get-PngSize (Join-Path $staging "color.png"); $o = Get-PngSize (Join-Path $staging "outline.png")
  if ($c[0] -ne 192 -or $c[1] -ne 192) { throw "color.png must be 192x192 (is $($c -join 'x'))." }
  if ($o[0] -ne 32 -or $o[1] -ne 32) { throw "outline.png must be 32x32 (is $($o -join 'x'))." }

  if ($includeAgent) {
    # Agents Toolkit templates use ${{VAR}}; fill the ones WorkWrapped uses.
    $daValues = @{
      APP_NAME_SUFFIX       = ""
      WEB_HOST              = $WebHost
      WW_MCP_SERVER_URL     = $McpServerUrl
      WW_MCP_AUTH_CONFIG_ID = $McpAuthConfigId
      WW_CONTACT_EMAIL      = $ContactEmail
    }
    foreach ($file in "declarativeAgent.json", "ai-plugin.json") {
      $text = Get-Content -Raw -Path (Join-Path $DeclarativeAgentPath $file)
      foreach ($k in $daValues.Keys) { $text = $text.Replace('${{' + $k + '}}', (ConvertTo-JsonString $daValues[$k])) }
      if ($text -match '\$\{\{[A-Z_]+\}\}') { throw "Unfilled placeholder in ${file}: $($Matches[0])" }
      $json = $text | ConvertFrom-Json -AsHashtable
      if ($file -eq "ai-plugin.json" -and -not $ContactEmail) { $json.Remove("contact_email") }
      $json | ConvertTo-Json -Depth 50 | Set-Content -Path (Join-Path $staging $file) -Encoding utf8NoBOM -WhatIf:$false
    }
    $manifest["copilotAgents"] = [ordered]@{ declarativeAgents = @([ordered]@{ id = "workwrappedDeclarativeAgent"; file = "declarativeAgent.json" }) }
  }
  $manifest | ConvertTo-Json -Depth 50 | Set-Content -Path (Join-Path $staging "manifest.json") -Encoding utf8NoBOM -WhatIf:$false

  # --- Schema validation (best effort: needs node + the repo's devDependencies) ---------------------------
  $validated = $false
  if (-not $SkipSchemaValidation) {
    $node = Get-Command node -ErrorAction SilentlyContinue
    $ajvAvailable = $inRepo -and (Test-Path (Join-Path $repoRoot "node_modules/ajv-draft-04"))
    if ($node -and $ajvAvailable) {
      & node (Join-Path $PSScriptRoot "validate.mjs") $staging | Out-Host
      if ($LASTEXITCODE -eq 1) { throw "The generated app package failed schema validation (see above)." }
      if ($LASTEXITCODE -eq 0) { $validated = $true } else { Write-Warning "Schema validation could not run (exit $LASTEXITCODE); continuing." }
    } else {
      Write-Verbose "Schema validation skipped (needs Node.js and 'pnpm install' in the repo)."
    }
  }

  # --- Zip (files at the archive root, as Teams requires) -----------------------------------------------
  $outDir = Split-Path -Parent $OutputPath
  if ($PSCmdlet.ShouldProcess($OutputPath, "Write Teams app package")) {
    if ($outDir -and -not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
    if (Test-Path $OutputPath) { Remove-Item $OutputPath -Force }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($staging, $OutputPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)
    Write-Host "Teams app package: $OutputPath (app id $TeamsAppId, version $Version$(if ($includeAgent) { ', with Copilot agent' } else { ', tab only' })$(if ($validated) { ', schema-valid' }))"
  }

  $result = [pscustomobject]@{
    Path            = $OutputPath
    TeamsAppId      = $TeamsAppId
    Version         = $Version
    IncludesAgent   = $includeAgent
    SchemaValidated = $validated
    ManifestSha256  = (Get-FileHash -Algorithm SHA256 -Path (Join-Path $staging "manifest.json")).Hash.ToLowerInvariant()
  }
  if ($PassThru) { return $result }
} finally {
  Remove-Item -Recurse -Force $staging -ErrorAction SilentlyContinue -WhatIf:$false
}
