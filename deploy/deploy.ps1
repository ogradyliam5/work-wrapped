#requires -Version 7.2
<#
.SYNOPSIS
  Deploys (or upgrades) WorkWrapped into your own Microsoft 365 tenant and Azure subscription in one command.

.DESCRIPTION
  Run it in Azure Cloud Shell (PowerShell) or locally with PowerShell 7 + Azure CLI + Node.js:

    git clone https://github.com/ogradyliam5/workwrapped.git
    cd workwrapped
    ./deploy/deploy.ps1                  # add -WhatIf first to see what it would do

  What it does (re-running it upgrades in place and converges to the same state):
    1. Preflight     - Azure CLI sign-in, tenant, subscription, the roles you have, tools.
    2. Azure         - resource group + infra/main.bicep: Static Web App (Free) for the web app and an
                       App Service plan (F1 by default) + Linux Node 24 web app for the MCP server.
    3. Entra ID      - registers/updates "WorkWrapped Web" (SPA) and "WorkWrapped API" (MCP server) with
                       scripts/register-entra-apps.ps1. Never grants admin consent: it prints the URLs.
    4. Artifacts     - downloads the latest GitHub release (or -ArtifactsPath, or -BuildLocally).
    5. Web app       - writes config.json (tenant, client id, MCP origin) and staticwebapp.config.json
                       (CSP connect-src + no-store for config.json), deploys with the SWA CLI.
    6. MCP server    - az webapp deploy (zip), Entra-protected, reads each user's report from their OneDrive.
    7. Health checks - both endpoints.
    8. Teams app     - deploy/out/workwrapped-teams-app.zip to upload in the Teams admin center.
    Optional: -IncludeCopilotStudio pushes the Copilot Studio agent with pac.

  Secrets (the OBO client secret and the export-link key) are never printed or written to disk: they go
  straight from Microsoft Entra / App Service into the App Service settings (through a private temporary
  parameters file that is deleted immediately). deploy/out/deployment.json holds non-secret values only.

  Full guide: docs/deployment.md

.EXAMPLE
  ./deploy/deploy.ps1 -WhatIf

.EXAMPLE
  ./deploy/deploy.ps1 -Location uksouth -Sku B1 -PublisherName "Contoso" -IncludeTeamsChannels

.EXAMPLE
  # Add the Microsoft 365 Copilot agent once the Entra SSO registration exists (see docs/deployment.md)
  ./deploy/deploy.ps1 -McpAuthConfigId <registration id> -CopilotSsoApplicationIdUri <application id uri>
#>
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingWriteHost', '', Justification = 'Interactive console output for the person deploying')]
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSUseShouldProcessForStateChangingFunctions', '', Justification = 'Helpers only touch private temp files; Azure/Entra changes are gated by ShouldProcess at the call sites')]
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSShouldProcess', '', Justification = 'Test-ShouldProcess forwards to the script-level PSCmdlet')]
[CmdletBinding(SupportsShouldProcess)]
param(
  # Short name used for Azure resource names and (if not "workwrapped") app registration names
  [ValidatePattern('^[a-z][a-z0-9-]{2,19}$')]
  [string] $Name = "workwrapped",
  # Resource group (created if missing). Default: rg-<Name>
  [string] $ResourceGroup,
  # Azure region for the App Service plan and MCP server
  [string] $Location = "westeurope",
  # Static Web Apps region (Free plan regions only). Default: nearest to -Location
  [ValidateSet("", "westeurope", "eastus2", "centralus", "westus2", "eastasia")]
  [string] $StaticWebAppLocation = "",
  # App Service plan for the MCP server. F1 is free; B1 for production rollouts (see docs/deployment.md)
  [ValidateSet("F1", "B1", "S1", "P0v3")]
  [string] $Sku = "F1",
  [string] $SubscriptionId,
  # Microsoft Entra tenant. Default: the tenant az is signed in to
  [string] $TenantId,
  # Override resource names (e.g. to adopt resources you created by hand)
  [string] $McpAppName,
  [string] $StaticWebAppName,
  [string] $PlanName,
  # Custom domain you have added to the Static Web App (no scheme), e.g. wrapped.contoso.com
  [string] $WebCustomHost = "",

  # --- Data sources and permissions (same switches as scripts/register-entra-apps.ps1) ---------------
  [switch] $IncludeTeamsChannels,
  [switch] $IncludeTranscripts,
  [switch] $MetadataOnly,
  [switch] $EnableCopilotChatApi,
  [switch] $UseAppFolder,
  [switch] $EnableNotificationOutbox,

  # --- Microsoft 365 Copilot declarative agent (Teams Developer Portal Entra SSO registration) -------
  [string] $CopilotSsoApplicationIdUri = "",
  [string] $McpAuthConfigId = "",

  # --- Pre-registered apps (e.g. GitHub Actions without Graph permissions) -----------------------------
  [switch] $SkipEntraRegistration,
  [string] $WebClientId,
  [string] $ApiClientId,
  [string] $ConnectorClientId,
  # Create a new OBO client secret even if the MCP server already has one
  [switch] $RotateOboSecret,

  # --- Artifacts -------------------------------------------------------------------------------------
  [string] $Repository = "ogradyliam5/workwrapped",
  [string] $ReleaseTag = "latest",
  # Folder containing workwrapped-web.zip and workwrapped-mcp.zip
  [string] $ArtifactsPath,
  # Build the artifacts from this clone with pnpm instead of downloading a release
  [switch] $BuildLocally,

  # --- Teams / Microsoft 365 app package -----------------------------------------------------------------
  [ValidateLength(1, 32)]
  [string] $PublisherName = "WorkWrapped",
  [string] $TeamsAppId,
  [string] $TeamsAppVersion,
  [string] $PrivacyUrl,
  [string] $TermsOfUseUrl,
  [string] $ContactEmail = "",

  # --- Copilot Studio agent (optional; needs pac signed in to the environment) -------------------------
  [switch] $IncludeCopilotStudio,
  [string] $PowerPlatformEnvironment,
  [string] $CopilotStudioSchemaName = "ww_WorkWrapped",
  [string] $PreferencesFlowId,

  # --- Behaviour -------------------------------------------------------------------------------------------
  # Don't ask for confirmation before changing anything
  [switch] $Yes,
  [switch] $SkipHealthCheck,
  [string] $OutDir
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$script:Cmdlet = $PSCmdlet
$script:IsWhatIf = [bool]$WhatIfPreference
$script:HealthFailures = [System.Collections.Generic.List[string]]::new()
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if (-not $OutDir) { $OutDir = Join-Path $PSScriptRoot "out" }
# Absolute, because later steps Push-Location into it and hand paths under it to other tools.
$OutDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
if ($ArtifactsPath) { $ArtifactsPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ArtifactsPath) }
$StatePath = Join-Path $OutDir "deployment.json"
$TemplateBicep = Join-Path $RepoRoot "infra/main.bicep"
$TemplateJson = Join-Path $RepoRoot "infra/main.json"
$RegisterScript = Join-Path $RepoRoot "scripts/register-entra-apps.ps1"
$TeamsPackageScript = Join-Path $PSScriptRoot "teams-app/New-TeamsAppPackage.ps1"
$GuidPattern = '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$'
$PlannedId = "00000000-0000-0000-0000-000000000000"
$SwaCli = "@azure/static-web-apps-cli@2"
$InGitHubActions = $env:GITHUB_ACTIONS -eq "true"

# ====================================================================================================
# Helpers
# ====================================================================================================
function Write-Step([string] $Text) { Write-Host ""; Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Info([string] $Text) { Write-Host "    $Text" }
function Write-Ok([string] $Text) { Write-Host "    [ok] $Text" -ForegroundColor Green }
function Write-Hint([string] $Text) { Write-Host "    [!]  $Text" -ForegroundColor Yellow }
function Test-ShouldProcess([string] $Target, [string] $Action) { return $script:Cmdlet.ShouldProcess($Target, $Action) }

function Test-Interactive {
  if ($env:CI -or $InGitHubActions -or $env:TF_BUILD) { return $false }
  if (-not [Environment]::UserInteractive) { return $false }
  if ([Environment]::GetCommandLineArgs() | Where-Object { $_ -match '^-NonI' }) { return $false }
  return $true
}

# Mask a secret in GitHub Actions logs (the ::add-mask:: line itself is never shown).
function Protect-Secret([string] $Value) { if ($InGitHubActions -and $Value) { Write-Host "::add-mask::$Value" } }

# Runs az and parses JSON. Never use it for commands whose output contains a secret you don't want parsed;
# for those use Invoke-AzValue with a --query that selects only what is needed.
function Invoke-AzJson {
  $azArgs = @($args)
  $out = & az @azArgs --only-show-errors -o json
  if ($LASTEXITCODE -ne 0) { throw "az $($azArgs[0..([Math]::Min(3, $azArgs.Count - 1))] -join ' ') failed (exit $LASTEXITCODE)." }
  $text = ($out -join "`n")
  if ([string]::IsNullOrWhiteSpace($text)) { return $null }
  return $text | ConvertFrom-Json -Depth 50
}

# Runs az with -o tsv and returns the trimmed value (or "" on failure when -AllowFailure).
function Invoke-AzValue {
  param([Parameter(Mandatory)] [string[]] $Arguments, [switch] $AllowFailure)
  $out = & az @Arguments --only-show-errors -o tsv 2>$null
  if ($LASTEXITCODE -ne 0) {
    if ($AllowFailure) { return "" }
    throw "az $($Arguments[0..([Math]::Min(3, $Arguments.Count - 1))] -join ' ') failed (exit $LASTEXITCODE)."
  }
  return (($out -join "`n").Trim())
}

function Get-Prop($Object, [string] $Path, $Default = $null) {
  $cur = $Object
  foreach ($part in $Path.Split('.')) {
    if ($null -eq $cur) { return $Default }
    if ($cur -is [System.Collections.IDictionary]) { if ($cur.Contains($part)) { $cur = $cur[$part] } else { return $Default } }
    elseif ($cur.PSObject.Properties[$part]) { $cur = $cur.$part }
    else { return $Default }
  }
  if ($null -eq $cur) { return $Default }
  return $cur
}

function New-RandomSecret([int] $Bytes = 48) {
  $b = [byte[]]::new($Bytes)
  [System.Security.Cryptography.RandomNumberGenerator]::Fill($b)
  return [Convert]::ToBase64String($b).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

# A private temporary folder (0700 on Linux/macOS) for files that briefly hold secrets.
function New-PrivateTempDir {
  $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("ww-deploy-" + [guid]::NewGuid().ToString("n"))
  [System.IO.Directory]::CreateDirectory($dir) | Out-Null
  if (-not $IsWindows) { [System.IO.File]::SetUnixFileMode($dir, [System.IO.UnixFileMode]"UserRead, UserWrite, UserExecute") }
  return $dir
}

function New-ZipFromDirectory([string] $Source, [string] $Destination) {
  if (Test-Path $Destination) { Remove-Item $Destination -Force }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  # .NET writes "/" separators, which App Service (Linux) needs; Compress-Archive on Windows may not.
  [System.IO.Compression.ZipFile]::CreateFromDirectory($Source, $Destination, [System.IO.Compression.CompressionLevel]::Optimal, $false)
}

function Expand-ZipClean([string] $Zip, [string] $Destination) {
  if (Test-Path $Destination) { Remove-Item -Recurse -Force $Destination }
  New-Item -ItemType Directory -Path $Destination | Out-Null
  Expand-Archive -Path $Zip -DestinationPath $Destination
}

function Get-StaticWebAppRegion([string] $Region) {
  $r = $Region.ToLowerInvariant() -replace '\s', ''
  if ($r -in "westeurope", "eastus2", "centralus", "westus2", "eastasia") { return $r }
  switch -Regex ($r) {
    '^(north|west)europe|^uk|^france|^germany|^norway|^sweden|^switzerland|^poland|^italy|^spain|^austria|^belgium|^denmark|^finland|^greece|^ireland' { return "westeurope" }
    '^(east|southeast)asia|^japan|^korea|^india|^central india|^south india|^australia|^newzealand|^indonesia|^malaysia|^taiwan' { return "eastasia" }
    '^westus|^westcentralus' { return "westus2" }
    '^(central|northcentral|southcentral)us' { return "centralus" }
    '^eastus|^canada|^brazil|^mexico|^chile' { return "eastus2" }
    default { return "westeurope" }
  }
}

function Get-PnpmCommand {
  if (Get-Command pnpm -ErrorAction SilentlyContinue) { return , @("pnpm") }
  if (Get-Command corepack -ErrorAction SilentlyContinue) { return , @("corepack", "pnpm") }
  throw "pnpm is required for -BuildLocally. Install it with 'npm install -g pnpm@10' or 'corepack enable'."
}

function Invoke-Native([string[]] $Command, [string] $What) {
  $exe = $Command[0]; $rest = @($Command | Select-Object -Skip 1)
  & $exe @rest
  if ($LASTEXITCODE -ne 0) { throw "$What failed (exit $LASTEXITCODE)." }
}

function Wait-Http {
  param([string] $Url, [string] $Method = "GET", [scriptblock] $Check, [int] $TimeoutSeconds = 300, [string] $What)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $last = "no response"
  do {
    try {
      $resp = Invoke-WebRequest -Uri $Url -Method $Method -SkipHttpErrorCheck -TimeoutSec 30 -MaximumRedirection 0 -ErrorAction Stop
      $verdict = & $Check $resp
      if ($verdict -eq $true) { return $true }
      $last = "HTTP $($resp.StatusCode) $verdict"
    } catch { $last = $_.Exception.Message }
    Start-Sleep -Seconds 10
  } while ((Get-Date) -lt $deadline)
  $script:HealthFailures.Add("$What ($Url): $last")
  Write-Hint "$What not healthy after $TimeoutSeconds s: $last"
  return $false
}

function Get-JsonBody($Resp) { try { return ([string]$Resp.Content | ConvertFrom-Json -AsHashtable) } catch { return $null } }
function Get-Header($Resp, [string] $Name) { $v = $Resp.Headers[$Name]; if ($null -eq $v) { return "" }; return ($v -join ", ") }

# ====================================================================================================
# 1. Preflight
# ====================================================================================================
Write-Step "1/8 Preflight"
if ($script:IsWhatIf) { Write-Info "What-if mode: nothing will be created or changed (read-only checks only)." }

if (-not (Get-Command az -ErrorAction SilentlyContinue)) { throw "Azure CLI (az) is required. In Azure Cloud Shell it is preinstalled; locally see https://aka.ms/azcli." }
$azVersion = (Invoke-AzJson version).'azure-cli'
if ([version]$azVersion -lt [version]"2.60.0") { throw "Azure CLI $azVersion is too old; 2.60 or newer is required (az upgrade)." }
Write-Ok "Azure CLI $azVersion"

$account = $null
try { $account = Invoke-AzJson account show } catch { $account = $null }
if (-not $account) {
  $tenantHint = if ($TenantId) { " --tenant $TenantId" } else { "" }
  throw "Azure CLI is not signed in. Run: az login$tenantHint   (Cloud Shell signs you in automatically)."
}
if (-not $TenantId) { $TenantId = $account.tenantId }
if ($account.tenantId -ne $TenantId) {
  throw "az is signed in to tenant $($account.tenantId) but -TenantId is $TenantId. Run: az login --tenant $TenantId"
}
$principalType = Get-Prop $account "user.type" "user"
Write-Ok "Signed in as $(Get-Prop $account 'user.name' '?') ($principalType) to tenant $TenantId"

# Subscription
if (-not $SubscriptionId) {
  $subs = @(Invoke-AzJson account list --query "[?tenantId=='$TenantId' && state=='Enabled'].{id:id,name:name,isDefault:isDefault}")
  if ($subs.Count -eq 0) { throw "No enabled Azure subscription found in tenant $TenantId. WorkWrapped needs one (the default resources are free)." }
  if ($subs.Count -eq 1) { $SubscriptionId = $subs[0].id }
  elseif (Test-Interactive) {
    Write-Info "Choose the Azure subscription to deploy into:"
    for ($i = 0; $i -lt $subs.Count; $i++) { Write-Info ("  [{0}] {1} ({2}){3}" -f ($i + 1), $subs[$i].name, $subs[$i].id, $(if ($subs[$i].isDefault) { "  <- current" } else { "" })) }
    $default = [Math]::Max(1, ([array]::IndexOf(@($subs.isDefault), $true) + 1))
    $choice = Read-Host "    Number [$default]"
    if (-not $choice) { $choice = $default }
    if ($choice -notmatch '^\d+$' -or [int]$choice -lt 1 -or [int]$choice -gt $subs.Count) { throw "Invalid choice '$choice'." }
    $SubscriptionId = $subs[[int]$choice - 1].id
  } else {
    $SubscriptionId = if ($account.tenantId -eq $TenantId) { $account.id } else { $subs[0].id }
  }
}
$Sub = @("--subscription", $SubscriptionId)
$subName = Invoke-AzValue -Arguments (@("account", "show", "--query", "name") + $Sub)
Write-Ok "Subscription: $subName ($SubscriptionId)"

if (-not $ResourceGroup) { $ResourceGroup = "rg-$Name" }
if (-not $StaticWebAppLocation) { $StaticWebAppLocation = Get-StaticWebAppRegion $Location }
if (-not $StaticWebAppName) { $StaticWebAppName = "$Name-web" }
if (-not $PlanName) { $PlanName = "asp-$Name" }
$AppNameSuffix = if ($Name -eq "workwrapped") { "" } else { " ($Name)" }
$DeploymentName = "workwrapped-$Name"

# Role hints (read-only; never blocks - assignments via groups, PIM or management groups may not show)
$roleNames = @()
if ($principalType -eq "user") {
  try {
    $me = Invoke-AzJson ad signed-in-user show --query "{id:id}"
    $dirRoles = Invoke-AzJson rest --method GET --uri 'https://graph.microsoft.com/v1.0/me/memberOf/microsoft.graph.directoryRole?$select=displayName'
    $roleNames = @($dirRoles.value | ForEach-Object { $_.displayName })
    $appAdmin = $roleNames | Where-Object { $_ -in "Global Administrator", "Application Administrator", "Cloud Application Administrator" }
    $canRegister = $false
    try {
      $policy = Invoke-AzJson rest --method GET --uri 'https://graph.microsoft.com/v1.0/policies/authorizationPolicy?$select=defaultUserRolePermissions'
      $canRegister = [bool](Get-Prop $policy "defaultUserRolePermissions.allowedToCreateApps" $false)
    } catch { Write-Verbose "Could not read the authorization policy: $($_.Exception.Message)" }
    if ($appAdmin) { Write-Ok "Entra role: $($appAdmin -join ', ') (can register the apps)" }
    elseif ($canRegister) { Write-Hint "No app-admin directory role; users may register apps here, so you will own the new apps. Updating apps someone else created needs Application Administrator." }
    else { Write-Hint "You have no Application Administrator / Cloud Application Administrator role and users can't register apps in this tenant: step 3 will fail. Ask an admin, or use -SkipEntraRegistration with existing client ids." }
    $consenter = $roleNames | Where-Object { $_ -in "Global Administrator", "Privileged Role Administrator", "Cloud Application Administrator", "Application Administrator" }
    if (-not $consenter) { Write-Hint "Admin consent must be granted afterwards by a Cloud Application Administrator (or Privileged Role Administrator)." }
    if ($roleNames -notcontains "Teams Administrator" -and $roleNames -notcontains "Global Administrator") { Write-Info "A Teams Administrator will need to upload the Teams app package at the end." }

    $azRoles = @(Invoke-AzJson role assignment list --assignee $me.id --scope "/subscriptions/$SubscriptionId" --include-inherited --include-groups --query "[].roleDefinitionName" @Sub)
    $azOk = $azRoles | Where-Object { $_ -in "Owner", "Contributor" }
    if ($azOk) { Write-Ok "Azure role on the subscription: $(@($azOk | Select-Object -Unique) -join ', ')" }
    else { Write-Hint "No Owner/Contributor role found on the subscription; you need Contributor on resource group '$ResourceGroup' (or the subscription to create it)." }
  } catch {
    Write-Hint "Could not read your roles ($($_.Exception.Message.Split([Environment]::NewLine)[0])); continuing."
  }
} else {
  Write-Info "Service principal sign-in: needs Contributor on the resource group$(if (-not $SkipEntraRegistration) { ' and Microsoft Graph Application.ReadWrite.OwnedBy (see docs/deployment.md)' })."
}

# Tools
$hasNode = [bool](Get-Command node -ErrorAction SilentlyContinue)
$hasNpx = [bool](Get-Command npx -ErrorAction SilentlyContinue)
if ($hasNode) { Write-Ok "Node.js $((& node --version).Trim())" }
if (-not ($hasNode -and $hasNpx)) {
  if ($script:IsWhatIf) { Write-Hint "Node.js/npx not found: needed to upload the web app with the Static Web Apps CLI." }
  else { throw "Node.js 20+ with npx is required to upload the web app (Azure Cloud Shell has it)." }
}
if ($BuildLocally) { $null = Get-PnpmCommand; Write-Ok "pnpm available (-BuildLocally)" }
$hasPac = [bool](Get-Command pac -ErrorAction SilentlyContinue)
if ($IncludeCopilotStudio -and -not $hasPac) { Write-Hint "-IncludeCopilotStudio needs the Power Platform CLI (pac); that step will be skipped." }
if ($BuildLocally -and $ArtifactsPath) { throw "Use either -BuildLocally or -ArtifactsPath, not both." }
if ($CopilotSsoApplicationIdUri -xor $McpAuthConfigId) {
  Write-Hint "The Copilot agent needs both -McpAuthConfigId and -CopilotSsoApplicationIdUri; it will be left out this time."
}
if ($SkipEntraRegistration -and (-not $WebClientId -or -not $ApiClientId)) {
  throw "-SkipEntraRegistration needs -WebClientId and -ApiClientId."
}
foreach ($pair in @(@("WebClientId", $WebClientId), @("ApiClientId", $ApiClientId), @("ConnectorClientId", $ConnectorClientId), @("TeamsAppId", $TeamsAppId))) {
  if ($pair[1] -and $pair[1] -notmatch $GuidPattern) { throw "-$($pair[0]) must be a GUID." }
}

# Microsoft.Web resource provider
$providerState = Invoke-AzValue -Arguments (@("provider", "show", "-n", "Microsoft.Web", "--query", "registrationState") + $Sub) -AllowFailure
if ($providerState -ne "Registered") {
  if (Test-ShouldProcess -Target "subscription $SubscriptionId" -Action "Register resource provider Microsoft.Web") {
    Write-Info "Registering the Microsoft.Web resource provider (one-off, takes a minute)..."
    Invoke-Native (@("az", "provider", "register", "-n", "Microsoft.Web", "--wait", "--only-show-errors") + $Sub) "Registering Microsoft.Web"
  }
} else { Write-Ok "Resource provider Microsoft.Web registered" }

# Previous run (non-secret state) - only reused for the same tenant, subscription and resource group
$state = $null
if (Test-Path $StatePath) {
  try {
    $prev = Get-Content -Raw $StatePath | ConvertFrom-Json -AsHashtable
    if ((Get-Prop $prev "tenantId") -eq $TenantId -and (Get-Prop $prev "azure.subscriptionId") -eq $SubscriptionId -and (Get-Prop $prev "azure.resourceGroup") -eq $ResourceGroup) { $state = $prev }
  } catch { Write-Hint "Ignoring unreadable $StatePath." }
}

# Existing resources (read-only)
$rgExists = (Invoke-AzValue -Arguments (@("group", "exists", "-n", $ResourceGroup) + $Sub)) -eq "true"
if (-not $McpAppName) { $McpAppName = Get-Prop $state "azure.mcpAppName" "" }
if (-not $McpAppName -and $rgExists) {
  $McpAppName = Invoke-AzValue -Arguments (@("deployment", "group", "show", "-g", $ResourceGroup, "-n", $DeploymentName, "--query", "properties.outputs.mcpAppName.value") + $Sub) -AllowFailure
}
if (-not $McpAppName -and $rgExists) {
  # Adopt a single existing "<Name>-mcp..." app (an earlier deployment, or one built by hand).
  $found = @((Invoke-AzValue -Arguments (@("webapp", "list", "-g", $ResourceGroup, "--query", "[?starts_with(name, '$Name-mcp')].name") + $Sub) -AllowFailure) -split "\s+" | Where-Object { $_ })
  if ($found.Count -gt 1) { throw "Several MCP apps in $ResourceGroup ($($found -join ', ')); pass -McpAppName to choose one." }
  if ($found.Count -eq 1) { $McpAppName = $found[0] }
}
if (-not $McpAppName) {
  # Globally unique, but stable for this subscription + resource group (so re-runs find it again).
  $h = [System.Security.Cryptography.SHA256]::HashData([System.Text.Encoding]::UTF8.GetBytes("$SubscriptionId/$ResourceGroup".ToLowerInvariant()))
  $McpAppName = "$Name-mcp-" + ([Convert]::ToHexString($h).Substring(0, 6).ToLowerInvariant())
}
$mcpExists = $false
if ($McpAppName -and $rgExists) {
  $mcpExists = [bool](Invoke-AzValue -Arguments (@("webapp", "show", "-g", $ResourceGroup, "-n", $McpAppName, "--query", "name") + $Sub) -AllowFailure)
}

# App registrations that already exist (read-only lookup by display name)
function Find-AppId([string] $DisplayName) {
  $ids = Invoke-AzValue -Arguments @("ad", "app", "list", "--display-name", $DisplayName, "--query", "[?displayName=='$DisplayName'].appId") -AllowFailure
  $list = @($ids -split "\s+" | Where-Object { $_ })
  if ($list.Count -gt 1) { throw "More than one app registration is named '$DisplayName'; delete the duplicate or pass the ids explicitly." }
  return ($list | Select-Object -First 1)
}
if (-not $WebClientId) { $WebClientId = Find-AppId "WorkWrapped Web$AppNameSuffix" }
if (-not $ApiClientId) { $ApiClientId = Find-AppId "WorkWrapped API$AppNameSuffix" }
$connectorExists = $false
if (-not $ConnectorClientId) {
  $ConnectorClientId = Find-AppId "WorkWrapped Copilot Connector$AppNameSuffix"
  $connectorExists = [bool]$ConnectorClientId
}
$hasSso = [bool]($CopilotSsoApplicationIdUri -and $McpAuthConfigId)

# Plan
Write-Step "Plan"
Write-Info "Tenant            $TenantId"
Write-Info "Subscription      $subName"
Write-Info "Resource group    $ResourceGroup ($(if ($rgExists) { 'exists' } else { "new, $Location" }))"
Write-Info "Web app           Static Web App '$StaticWebAppName' (Free, $StaticWebAppLocation)$(if ($WebCustomHost) { ", served at $WebCustomHost" })"
Write-Info "MCP server        App Service '$(if ($McpAppName) { $McpAppName } else { "$Name-mcp-<unique>" })' ($(if ($mcpExists) { 'exists' } else { 'new' })) on plan '$PlanName' ($Sku, Linux, Node 24)"
Write-Info "App registrations $(if ($SkipEntraRegistration) { 'use existing ids (not changed)' } else { "create/update 'WorkWrapped Web$AppNameSuffix', 'WorkWrapped API$AppNameSuffix'$(if ($IncludeCopilotStudio -or $connectorExists) { ", 'WorkWrapped Copilot Connector$AppNameSuffix'" })" })"
$sources = @("mail", "calendar", "Teams chats", "files", "Planner/To Do") + @($(if ($IncludeTeamsChannels) { "Teams channels" })) + @($(if ($IncludeTranscripts) { "meeting transcripts" }))
Write-Info "Data sources      $($sources -join ', ')$(if ($MetadataOnly) { ' (metadata only)' })$(if ($EnableCopilotChatApi) { '; Copilot Chat API on' })"
Write-Info "Artifacts         $(if ($BuildLocally) { 'build from this clone' } elseif ($ArtifactsPath) { $ArtifactsPath } else { "GitHub release '$ReleaseTag' of $Repository" })"
Write-Info "Teams app         deploy/out/workwrapped-teams-app.zip$(if ($hasSso) { ' (tab + Microsoft 365 Copilot agent)' } else { ' (personal tab)' })"
if ($IncludeCopilotStudio) { Write-Info "Copilot Studio    push agent '$CopilotStudioSchemaName'$(if ($PowerPlatformEnvironment) { " to $PowerPlatformEnvironment" })" }

if (-not $script:IsWhatIf -and -not $Yes -and (Test-Interactive)) {
  $answer = Read-Host "    Proceed? [y/N]"
  if ($answer -notmatch '^(y|yes)$') { Write-Info "Cancelled; nothing was changed."; return }
}

# ====================================================================================================
# 2. Artifacts (before anything changes, so a bad download stops the run early)
# ====================================================================================================
Write-Step "2/8 Artifacts"
$artifactDir = Join-Path $OutDir "artifacts"
$webZip = Join-Path $artifactDir "workwrapped-web.zip"
$mcpZip = Join-Path $artifactDir "workwrapped-mcp.zip"
$artifactSource = ""
$releaseVersion = ""

function Test-ArtifactChecksum([string] $Dir) {
  $sumsFile = Join-Path $Dir "SHA256SUMS.txt"
  if (-not (Test-Path $sumsFile)) { Write-Hint "No SHA256SUMS.txt alongside the artifacts; integrity not verified."; return }
  foreach ($line in Get-Content $sumsFile) {
    if ($line -notmatch '^([0-9a-fA-F]{64})\s+\*?(.+)$') { continue }
    $expected = $Matches[1].ToLowerInvariant(); $file = Join-Path $Dir $Matches[2].Trim()
    if (-not (Test-Path $file)) { continue }
    $actual = (Get-FileHash -Algorithm SHA256 -Path $file).Hash.ToLowerInvariant()
    if ($actual -ne $expected) { throw "Checksum mismatch for $([System.IO.Path]::GetFileName($file)); refusing to deploy it." }
  }
  Write-Ok "Checksums verified (SHA256SUMS.txt)"
}

if ($BuildLocally) {
  $artifactSource = "local build"
  $releaseVersion = (Get-Content -Raw (Join-Path $RepoRoot "package.json") | ConvertFrom-Json).version
  if (Test-ShouldProcess -Target $RepoRoot -Action "pnpm install and build web app + MCP server") {
    foreach ($f in "apps/web/.env.local", "apps/web/.env.production", "apps/web/.env.production.local") {
      if (Test-Path (Join-Path $RepoRoot $f)) { Write-Hint "$f exists: its VITE_* values are baked in as a fallback (config.json still takes precedence)." }
    }
    $pnpm = Get-PnpmCommand
    Push-Location $RepoRoot
    try {
      Invoke-Native ($pnpm + @("install", "--frozen-lockfile")) "pnpm install"
      Invoke-Native ($pnpm + @("--filter", "@workwrapped/export", "build:template")) "Export template build"
      Invoke-Native ($pnpm + @("--filter", "@workwrapped/web", "build")) "Web app build"
      Invoke-Native ($pnpm + @("--filter", "@workwrapped/mcp-server", "build:app")) "MCP App build"
      Invoke-Native ($pnpm + @("--filter", "@workwrapped/mcp-server", "bundle")) "MCP server bundle"
    } finally { Pop-Location }
    New-Item -ItemType Directory -Force -Path $artifactDir | Out-Null
    $webDist = Join-Path $RepoRoot "apps/web/dist"
    $tmp = New-PrivateTempDir
    try {
      Copy-Item -Recurse -Path (Join-Path $webDist "*") -Destination $tmp
      Remove-Item (Join-Path $tmp "config.json") -ErrorAction SilentlyContinue
      New-ZipFromDirectory $tmp $webZip
    } finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
    New-ZipFromDirectory (Join-Path $RepoRoot "apps/mcp-server/deploy") $mcpZip
    Write-Ok "Built $([System.IO.Path]::GetFileName($webZip)) and $([System.IO.Path]::GetFileName($mcpZip))"
  }
} elseif ($ArtifactsPath) {
  $artifactSource = (Resolve-Path $ArtifactsPath).Path
  foreach ($f in "workwrapped-web.zip", "workwrapped-mcp.zip") {
    if (-not (Test-Path (Join-Path $ArtifactsPath $f))) { throw "$f not found in $ArtifactsPath." }
  }
  Test-ArtifactChecksum $ArtifactsPath
  if (Test-ShouldProcess -Target $artifactDir -Action "Copy artifacts") {
    New-Item -ItemType Directory -Force -Path $artifactDir | Out-Null
    Copy-Item (Join-Path $ArtifactsPath "workwrapped-web.zip") $webZip -Force
    Copy-Item (Join-Path $ArtifactsPath "workwrapped-mcp.zip") $mcpZip -Force
  }
  Write-Ok "Using artifacts from $artifactSource"
} else {
  $wanted = @("workwrapped-web.zip", "workwrapped-mcp.zip", "SHA256SUMS.txt")
  $useGh = $false
  if (Get-Command gh -ErrorAction SilentlyContinue) { & gh auth status *> $null; $useGh = ($LASTEXITCODE -eq 0) }
  $tag = $ReleaseTag
  $headers = @{ "User-Agent" = "workwrapped-deploy"; "Accept" = "application/vnd.github+json"; "X-GitHub-Api-Version" = "2022-11-28" }
  $rel = $null; $assetNames = @(); $releaseError = ""
  try {
    if ($useGh) {
      $viewArgs = @("release", "view") + @($(if ($ReleaseTag -ne "latest") { $ReleaseTag })) + @("-R", $Repository, "--json", "tagName,assets")
      $relText = (& gh @viewArgs 2>$null) -join "`n"
      if ($LASTEXITCODE -ne 0 -or -not $relText) { throw "gh release view exited $LASTEXITCODE" }
      $rel = $relText | ConvertFrom-Json
      $tag = $rel.tagName
    } else {
      $token = if ($env:GH_TOKEN) { $env:GH_TOKEN } elseif ($env:GITHUB_TOKEN) { $env:GITHUB_TOKEN } else { "" }
      if ($token) { $headers["Authorization"] = "Bearer $token" }
      $relUrl = if ($ReleaseTag -eq "latest") { "https://api.github.com/repos/$Repository/releases/latest" } else { "https://api.github.com/repos/$Repository/releases/tags/$ReleaseTag" }
      $rel = Invoke-RestMethod -Uri $relUrl -Headers $headers
      $tag = $rel.tag_name
    }
    $assetNames = @($rel.assets | ForEach-Object { $_.name })
    foreach ($f in "workwrapped-web.zip", "workwrapped-mcp.zip") { if ($assetNames -notcontains $f) { throw "release $tag has no asset $f" } }
  } catch { $releaseError = $_.Exception.Message }
  if ($releaseError) {
    $msg = "Could not use release '$ReleaseTag' of ${Repository}: $releaseError. For a private repository run 'gh auth login' or set GH_TOKEN; or use -BuildLocally / -ArtifactsPath."
    if ($script:IsWhatIf) { Write-Hint $msg } else { throw $msg }
  }
  $artifactSource = "https://github.com/$Repository/releases/tag/$tag"
  $releaseVersion = $tag -replace '^v', ''
  if ($releaseError) {
    # what-if only
  } elseif (Test-ShouldProcess -Target $artifactDir -Action "Download release $tag assets") {
    if (Test-Path $artifactDir) { Remove-Item -Recurse -Force $artifactDir }
    New-Item -ItemType Directory -Force -Path $artifactDir | Out-Null
    if ($useGh) {
      $dlArgs = @("release", "download", $tag, "-R", $Repository, "-D", $artifactDir, "--clobber")
      foreach ($w in $wanted) { if ($assetNames -contains $w) { $dlArgs += @("-p", $w) } }
      & gh @dlArgs
      if ($LASTEXITCODE -ne 0) { throw "gh release download failed." }
    } else {
      foreach ($asset in $rel.assets) {
        if ($wanted -notcontains $asset.name) { continue }
        $h = $headers.Clone(); $h["Accept"] = "application/octet-stream"
        Invoke-WebRequest -Uri $asset.url -Headers $h -OutFile (Join-Path $artifactDir $asset.name) | Out-Null
      }
    }
    Test-ArtifactChecksum $artifactDir
    Write-Ok "Downloaded release $tag"
  } else { Write-Info "Release $tag found with assets: $($assetNames -join ', ')" }
}
if ($releaseVersion -notmatch '^\d+\.\d+\.\d+$') { $releaseVersion = ($releaseVersion -replace '[-+].*$', '') }
if ($releaseVersion -notmatch '^\d+\.\d+\.\d+$') {
  # -ArtifactsPath carries no version: use this clone's, so the Teams package version matches a -BuildLocally run
  # (Teams only accepts an updated package with a higher version).
  $pkg = Join-Path $RepoRoot "package.json"
  $releaseVersion = if (Test-Path $pkg) { [string](Get-Content -Raw $pkg | ConvertFrom-Json).version } else { "" }
  if ($releaseVersion -notmatch '^\d+\.\d+\.\d+$') { $releaseVersion = "1.0.0" }
}

# ====================================================================================================
# 3. Azure resources (infra/main.bicep)
# ====================================================================================================
$template = $TemplateBicep
$bicepOk = $false
try { & az bicep version --only-show-errors *> $null; $bicepOk = ($LASTEXITCODE -eq 0) } catch { $bicepOk = $false }
if (-not $bicepOk) { $template = $TemplateJson }

# Read the secrets the MCP server already has so a re-run keeps them (values stay in memory only).
$existingOboSecret = ""; $linkSecret = ""; $hasOboSecret = $false
if ($mcpExists) {
  $count = Invoke-AzValue -Arguments (@("webapp", "config", "appsettings", "list", "-g", $ResourceGroup, "-n", $McpAppName, "--query", "length([?name=='WW_ENTRA_CLIENT_SECRET' && value != null && value != ''])") + $Sub) -AllowFailure
  $hasOboSecret = ($count -match '^\d+$' -and [int]$count -gt 0)
}
if ($mcpExists -and -not $script:IsWhatIf) {
  $existingOboSecret = Invoke-AzValue -Arguments (@("webapp", "config", "appsettings", "list", "-g", $ResourceGroup, "-n", $McpAppName, "--query", "[?name=='WW_ENTRA_CLIENT_SECRET'].value | [0]") + $Sub) -AllowFailure
  $linkSecret = Invoke-AzValue -Arguments (@("webapp", "config", "appsettings", "list", "-g", $ResourceGroup, "-n", $McpAppName, "--query", "[?name=='WW_LINK_SECRET'].value | [0]") + $Sub) -AllowFailure
}
if ($existingOboSecret -eq "None") { $existingOboSecret = "" }
# In a real run, only a secret we could actually read counts: otherwise a new one is created (never silently lost).
if (-not $script:IsWhatIf) { $hasOboSecret = [bool]$existingOboSecret }
if (-not $linkSecret -or $linkSecret -eq "None" -or $linkSecret.Length -lt 32) { $linkSecret = New-RandomSecret }
if (-not $existingOboSecret -and $env:WW_OBO_CLIENT_SECRET) { $existingOboSecret = $env:WW_OBO_CLIENT_SECRET }
Protect-Secret $existingOboSecret; Protect-Secret $linkSecret

function Get-InfraParameterSet([string] $Api, [string] $Web, [string] $Connector, [string] $OboSecret) {
  $p = [ordered]@{
    name                 = $Name
    location             = $Location
    staticWebAppLocation = $StaticWebAppLocation
    sku                  = $Sku
    staticWebAppName     = $StaticWebAppName
    planName             = $PlanName
    tenantId             = $TenantId
    apiClientId          = $Api
    webClientId          = $Web
    connectorClientId    = $Connector
    useAppFolder         = [bool]$UseAppFolder
    linkSecret           = $linkSecret
  }
  if ($McpAppName) { $p["mcpAppName"] = $McpAppName }
  if ($WebCustomHost) { $p["webCustomHost"] = $WebCustomHost }
  if ($hasSso) { $p["copilotSsoApplicationIdUri"] = $CopilotSsoApplicationIdUri }
  if ($OboSecret) { $p["oboClientSecret"] = $OboSecret }
  return $p
}

function Invoke-InfraDeployment([System.Collections.IDictionary] $Parameters, [switch] $WhatIfOnly) {
  $dir = New-PrivateTempDir
  try {
    $file = Join-Path $dir "parameters.json"
    $doc = [ordered]@{
      '$schema'      = "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#"
      contentVersion = "1.0.0.0"
      parameters     = [ordered]@{}
    }
    foreach ($k in $Parameters.Keys) { if ($null -ne $Parameters[$k] -and "$($Parameters[$k])" -ne "") { $doc.parameters[$k] = @{ value = $Parameters[$k] } } }
    $doc | ConvertTo-Json -Depth 10 | Set-Content -Path $file -Encoding utf8NoBOM -WhatIf:$false
    if (-not $IsWindows) { [System.IO.File]::SetUnixFileMode($file, [System.IO.UnixFileMode]"UserRead, UserWrite") }
    if ($WhatIfOnly) {
      # ResourceIdOnly: lists what would be created/modified without echoing property values (no secrets).
      & az deployment group what-if -g $ResourceGroup -n $DeploymentName --template-file $template --parameters "@$file" --result-format ResourceIdOnly --only-show-errors @Sub | Out-Host
      if ($LASTEXITCODE -ne 0) { Write-Hint "what-if failed (exit $LASTEXITCODE)." }
      return $null
    }
    # stderr goes to a file so a known failure can be explained; az never echoes @secure() parameter values.
    $errFile = Join-Path $dir "az-error.txt"
    $out = & az deployment group create -g $ResourceGroup -n $DeploymentName --template-file $template --parameters "@$file" --query "properties.outputs" --only-show-errors -o json @Sub 2> $errFile
    if ($LASTEXITCODE -ne 0) {
      $err = [string](Get-Content -Raw $errFile -ErrorAction SilentlyContinue)
      if ($err) { Write-Host $err.Trim() -ForegroundColor Red }
      if ($err -match 'SubscriptionIsOverQuotaForSku') {
        throw "This subscription has no quota for App Service plan '$Sku' in '$Location' (new and free subscriptions often have none in some regions). Re-run with another -Location (for example uksouth, westeurope or swedencentral), or -Sku B1 (paid), or request quota at https://aka.ms/azure-quota (Provider: App Service)."
      }
      throw "Deploying the Azure resources failed (exit $LASTEXITCODE); see the error above."
    }
    $text = ($out -join "`n")
    if ([string]::IsNullOrWhiteSpace($text)) { return $null }
    return $text | ConvertFrom-Json -Depth 50
  } finally {
    Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue -WhatIf:$false
  }
}

Write-Step "3/8 Azure resources ($([System.IO.Path]::GetFileName($template)))"
$infraParams = Get-InfraParameterSet -Api $ApiClientId -Web $WebClientId -Connector $ConnectorClientId -OboSecret $existingOboSecret
$outputs = $null
if (-not $rgExists) {
  if (Test-ShouldProcess -Target $ResourceGroup -Action "Create resource group in $Location") {
    Invoke-AzJson group create -n $ResourceGroup -l $Location --tags app=workwrapped @Sub | Out-Null
    Write-Ok "Created resource group $ResourceGroup"
    $rgExists = $true
  }
}
if ($script:IsWhatIf) {
  if ($rgExists) { Write-Info "What-if for $ResourceGroup (resource ids and change types only):"; Invoke-InfraDeployment $infraParams -WhatIfOnly | Out-Null }
  else { Write-Info "What if: would deploy $([System.IO.Path]::GetFileName($template)) into the new resource group (Static Web App, App Service plan, web app)." }
} elseif (Test-ShouldProcess -Target $ResourceGroup -Action "Deploy $([System.IO.Path]::GetFileName($template))") {
  $outputs = Invoke-InfraDeployment $infraParams
  Write-Ok "Infrastructure deployed"
}

$webDefaultHost = Get-Prop $outputs "webHostName.value" ""
$webHost = Get-Prop $outputs "webHost.value" ""
$mcpHost = Get-Prop $outputs "mcpHostName.value" ""
if (-not $outputs) {
  # What-if: use what exists already, or placeholders.
  if ($rgExists) {
    $webDefaultHost = Invoke-AzValue -Arguments (@("staticwebapp", "show", "-g", $ResourceGroup, "-n", $StaticWebAppName, "--query", "defaultHostname") + $Sub) -AllowFailure
    if ($mcpExists) { $mcpHost = Invoke-AzValue -Arguments (@("webapp", "show", "-g", $ResourceGroup, "-n", $McpAppName, "--query", "defaultHostName") + $Sub) -AllowFailure }
  }
  if (-not $webDefaultHost) { $webDefaultHost = "new-static-web-app.azurestaticapps.net" }
  if (-not $mcpHost) { $mcpHost = "$(if ($McpAppName) { $McpAppName } else { "$Name-mcp-new" }).azurewebsites.net" }
  $webHost = if ($WebCustomHost) { $WebCustomHost } else { $webDefaultHost }
} else {
  $McpAppName = Get-Prop $outputs "mcpAppName.value" $McpAppName
}
$webOrigin = "https://$webHost"
$mcpOrigin = "https://$mcpHost"
$mcpServerUrl = "$mcpOrigin/mcp"
Write-Info "Web app    $webOrigin"
Write-Info "MCP server $mcpServerUrl"

# ====================================================================================================
# 4. Microsoft Entra app registrations
# ====================================================================================================
Write-Step "4/8 Microsoft Entra app registrations"
$reg = $null
$newOboSecret = ""
$oboSecretExpires = $null
if ($SkipEntraRegistration) {
  Write-Info "Skipped (-SkipEntraRegistration); using Web $WebClientId and API $ApiClientId."
} else {
  $regArgs = @{
    TenantId                   = $TenantId
    WebHost                    = $webHost
    AdditionalWebHosts         = @($(if ($WebCustomHost -and $webDefaultHost -ne $WebCustomHost) { $webDefaultHost }))
    McpServerUrl               = $mcpServerUrl
    IncludeTeamsChannels       = $IncludeTeamsChannels
    IncludeTranscripts         = $IncludeTranscripts
    MetadataOnly               = $MetadataOnly
    EnableCopilotChatApi       = $EnableCopilotChatApi
    UseAppFolder               = $UseAppFolder
    EnableNotificationOutbox   = $EnableNotificationOutbox
    CreateConnectorClient      = [bool]($IncludeCopilotStudio -or $connectorExists)
    CopilotSsoApplicationIdUri = $(if ($hasSso) { $CopilotSsoApplicationIdUri } else { "" })
    CreateApiSecret            = [bool]($RotateOboSecret -or -not ($existingOboSecret -or $hasOboSecret))
    AppNameSuffix              = $AppNameSuffix
    NoEnvFile                  = $true
    PassThru                   = $true
    Quiet                      = $true
  }
  $reg = & $RegisterScript @regArgs -WhatIf:$script:IsWhatIf
  $WebClientId = $reg.WebClientId
  $ApiClientId = $reg.ApiClientId
  $ConnectorClientId = $reg.ConnectorClientId
  if ($reg.ApiClientSecret) {
    $newOboSecret = $reg.ApiClientSecret
    $reg.ApiClientSecret = $null
    $oboSecretExpires = $reg.ApiSecretExpiresOn
    Protect-Secret $newOboSecret
    Write-Ok "Created a new OBO client secret for 'WorkWrapped API$AppNameSuffix' (stored only in App Service settings)."
  }
  Write-Ok "Web $WebClientId, API $ApiClientId$(if ($ConnectorClientId) { ", connector $ConnectorClientId" })"
}
$oboSecret = if ($newOboSecret) { $newOboSecret } else { $existingOboSecret }
if (-not $oboSecret -and -not $script:IsWhatIf) {
  Write-Hint "No OBO client secret is configured: the MCP server can't open reports from OneDrive until one is set (re-run without -SkipEntraRegistration, or set WW_OBO_CLIENT_SECRET)."
}
$apiScope = "api://$ApiClientId/access_as_user"

# Re-apply the infrastructure if anything the MCP server's settings depend on changed.
$finalParams = Get-InfraParameterSet -Api $ApiClientId -Web $WebClientId -Connector $ConnectorClientId -OboSecret $oboSecret
$changed = @($finalParams.Keys | Where-Object { "$($finalParams[$_])" -ne "$($infraParams[$_])" })
if ($changed.Count -gt 0 -and -not $script:IsWhatIf) {
  if (Test-ShouldProcess -Target $ResourceGroup -Action "Update MCP server settings ($($changed -join ', ' -replace 'oboClientSecret','OBO secret'))") {
    $outputs = Invoke-InfraDeployment $finalParams
    Write-Ok "MCP server settings updated"
  }
}
$oboSecret = $null; $newOboSecret = $null; $existingOboSecret = $null

# ====================================================================================================
# 5. Web app (Static Web Apps)
# ====================================================================================================
Write-Step "5/8 Web app"
$siteDir = Join-Path $OutDir "web"
$runtimeConfig = [ordered]@{
  clientId          = $WebClientId
  tenantId          = $TenantId
  mcpOrigin         = $mcpOrigin
  apiScope          = $apiScope
  enableCopilotApis = [bool]$EnableCopilotChatApi
}

function Update-SwaConfig([string] $Path, [string] $McpOrigin) {
  $cfg = Get-Content -Raw -Path $Path | ConvertFrom-Json -AsHashtable
  if (-not $cfg.Contains("globalHeaders")) { $cfg["globalHeaders"] = [ordered]@{} }
  $csp = [string](Get-Prop $cfg "globalHeaders.Content-Security-Policy" "default-src 'self'")
  $directives = [System.Collections.Generic.List[string]]::new()
  foreach ($d in ($csp -split ';')) { if ($d.Trim()) { $directives.Add($d.Trim()) } }
  $i = $directives.FindIndex([Predicate[string]] { param($x) $x -match '^connect-src(\s|$)' })
  if ($i -lt 0) { $directives.Add("connect-src 'self' $McpOrigin") }
  elseif (($directives[$i] -split '\s+') -notcontains $McpOrigin) { $directives[$i] = "$($directives[$i]) $McpOrigin" }
  $cfg["globalHeaders"]["Content-Security-Policy"] = ($directives -join "; ")

  # config.json must never be cached: it is what points the app at this tenant.
  $routes = [System.Collections.Generic.List[object]]::new()
  if ($cfg.Contains("routes") -and $cfg["routes"]) { foreach ($r in $cfg["routes"]) { if ($r["route"] -ne "/config.json") { $routes.Add($r) } } }
  $routes.Insert(0, [ordered]@{ route = "/config.json"; headers = [ordered]@{ "Cache-Control" = "no-store" } })
  $cfg["routes"] = $routes.ToArray()
  if ($cfg.Contains("navigationFallback")) {
    $ex = @(Get-Prop $cfg "navigationFallback.exclude" @())
    if ($ex -notcontains "/config.json") { $cfg["navigationFallback"]["exclude"] = @($ex) + "/config.json" }
  }
  $cfg | ConvertTo-Json -Depth 20 | Set-Content -Path $Path -Encoding utf8NoBOM
}

$swaDeployed = $false
if (Test-ShouldProcess -Target "Static Web App $StaticWebAppName" -Action "Write config.json and deploy the web app") {
  Expand-ZipClean $webZip $siteDir
  Remove-Item (Join-Path $siteDir "config.json") -ErrorAction SilentlyContinue
  $runtimeConfig | ConvertTo-Json | Set-Content -Path (Join-Path $siteDir "config.json") -Encoding utf8NoBOM
  $swaConfigPath = Join-Path $siteDir "staticwebapp.config.json"
  if (-not (Test-Path $swaConfigPath)) { throw "workwrapped-web.zip has no staticwebapp.config.json." }
  Update-SwaConfig $swaConfigPath $mcpOrigin
  Write-Ok "Wrote config.json and staticwebapp.config.json"

  $swaToken = Invoke-AzValue -Arguments (@("staticwebapp", "secrets", "list", "-g", $ResourceGroup, "-n", $StaticWebAppName, "--query", "properties.apiKey") + $Sub)
  Protect-Secret $swaToken
  $env:SWA_CLI_DEPLOYMENT_TOKEN = $swaToken
  $swaToken = $null
  Push-Location $OutDir
  try {
    & npx --yes $SwaCli deploy $siteDir --env production --swa-config-location $siteDir --no-use-keychain
    if ($LASTEXITCODE -ne 0) { throw "Static Web Apps deployment failed (exit $LASTEXITCODE)." }
  } finally {
    Pop-Location
    Remove-Item Env:SWA_CLI_DEPLOYMENT_TOKEN -ErrorAction SilentlyContinue
  }
  $swaDeployed = $true
  Write-Ok "Web app deployed to $webOrigin"
} else {
  Write-Info "config.json would be: $($runtimeConfig | ConvertTo-Json -Compress)"
}

# ====================================================================================================
# 6. MCP server (App Service)
# ====================================================================================================
Write-Step "6/8 MCP server"
$mcpDeployed = $false
if (Test-ShouldProcess -Target "App Service $(if ($McpAppName) { $McpAppName } else { "$Name-mcp-<unique>" })" -Action "Deploy workwrapped-mcp.zip") {
  Invoke-Native (@("az", "webapp", "deploy", "-g", $ResourceGroup, "-n", $McpAppName, "--src-path", $mcpZip, "--type", "zip", "--clean", "true", "--restart", "true", "--only-show-errors", "-o", "none") + $Sub) "MCP server deployment"
  $mcpDeployed = $true
  Write-Ok "MCP server deployed to $mcpServerUrl"
}

# ====================================================================================================
# 7. Health checks
# ====================================================================================================
Write-Step "7/8 Health checks"
if ($script:IsWhatIf -or $SkipHealthCheck) {
  Write-Info "Skipped$(if ($script:IsWhatIf) { ' (what-if)' })."
} else {
  if ($mcpDeployed) {
    # F1 starts cold: allow a few minutes.
    if (Wait-Http -Url "$mcpOrigin/healthz" -What "MCP /healthz" -TimeoutSeconds 420 -Check {
        param($r) $j = Get-JsonBody $r
        if ($r.StatusCode -ne 200 -or -not $j) { return "" }
        if ($j["status"] -ne "ok") { return "status=$($j['status'])" }
        if ($j["auth"] -ne "entra") { return "auth=$($j['auth']) (expected entra)" }
        if ($j["ui"] -ne "built") { return "player UI missing" }
        return $true
      }) { Write-Ok "MCP server healthy (auth=entra, store=onedrive, player built)" }
    if (Wait-Http -Url "$mcpOrigin/.well-known/oauth-protected-resource" -What "MCP protected-resource metadata" -TimeoutSeconds 60 -Check {
        param($r) $j = Get-JsonBody $r; if ($r.StatusCode -eq 200 -and $j -and $j["resource"] -eq $mcpServerUrl) { return $true }; return "unexpected resource"
      }) { Write-Ok "Protected-resource metadata advertises $mcpServerUrl" }
    if (Wait-Http -Url $mcpServerUrl -Method POST -What "MCP rejects anonymous calls" -TimeoutSeconds 60 -Check {
        param($r) if ($r.StatusCode -eq 401) { return $true }; return "expected 401"
      }) { Write-Ok "Anonymous MCP calls are rejected (401)" }
  }
  if ($swaDeployed) {
    if (Wait-Http -Url "$webOrigin/config.json" -What "Web config.json" -TimeoutSeconds 300 -Check {
        param($r) $j = Get-JsonBody $r
        if ($r.StatusCode -ne 200 -or -not $j) { return "" }
        if ($j["clientId"] -ne $WebClientId) { return "stale config.json" }
        if ((Get-Header $r "Cache-Control") -notmatch "no-store") { return "Cache-Control is not no-store" }
        return $true
      }) { Write-Ok "config.json served (no-store) with this tenant's client id" }
    if (Wait-Http -Url "$webOrigin/" -What "Web app" -TimeoutSeconds 120 -Check {
        param($r) if ($r.StatusCode -ne 200) { return "" }
        if ((Get-Header $r "Content-Security-Policy") -notmatch [regex]::Escape($mcpOrigin)) { return "CSP connect-src lacks the MCP origin" }
        return $true
      }) { Write-Ok "Web app up; CSP allows the MCP server" }
    if (Wait-Http -Url "$webOrigin/redirect.html" -What "Sign-in redirect page" -TimeoutSeconds 60 -Check {
        param($r) if ($r.StatusCode -eq 200) { return $true }; return ""
      }) { Write-Ok "Sign-in redirect page /redirect.html" }
  }
}

# ====================================================================================================
# 8. Teams / Microsoft 365 app package
# ====================================================================================================
Write-Step "8/8 Teams / Microsoft 365 app package"
$teamsZip = Join-Path $OutDir "workwrapped-teams-app.zip"
$teamsResult = $null
$teamsVersion = $releaseVersion
$teamsInputsHash = ""
if ($WebClientId -and $WebClientId -ne $PlannedId) {
  # The version must go up whenever the package changes, or the admin center refuses the update.
  $hashInput = [System.Text.StringBuilder]::new()
  foreach ($v in $webHost, $WebClientId, $TeamsAppId, $PublisherName, $PrivacyUrl, $TermsOfUseUrl, $ContactEmail, $(if ($hasSso) { "$mcpServerUrl|$McpAuthConfigId" })) { [void]$hashInput.Append("$v|") }
  $templateFiles = @("manifest.template.json", "color.png", "outline.png") | ForEach-Object { Join-Path $PSScriptRoot "teams-app/$_" }
  $templateFiles += @("declarativeAgent.json", "ai-plugin.json") | ForEach-Object { Join-Path $RepoRoot "agents/declarative-agent/appPackage/$_" }
  foreach ($f in $templateFiles) { if (Test-Path $f) { [void]$hashInput.Append((Get-FileHash -Algorithm SHA256 $f).Hash) } }
  $teamsInputsHash = [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData([System.Text.Encoding]::UTF8.GetBytes($hashInput.ToString()))).ToLowerInvariant()
  $prevVersion = Get-Prop $state "teamsApp.version" ""
  $prevHash = Get-Prop $state "teamsApp.inputsHash" ""
  if ($TeamsAppVersion) { $teamsVersion = $TeamsAppVersion }
  elseif ($prevVersion -and [version]$prevVersion -ge [version]$teamsVersion) {
    if ($prevHash -eq $teamsInputsHash) { $teamsVersion = $prevVersion }
    else { $pv = [version]$prevVersion; $teamsVersion = "$($pv.Major).$($pv.Minor).$($pv.Build + 1)" }
  }
  $pkgArgs = @{
    WebHost       = $webHost
    WebClientId   = $WebClientId
    Version       = $teamsVersion
    PublisherName = $PublisherName
    OutputPath    = $teamsZip
    PassThru      = $true
  }
  if ($TeamsAppId) { $pkgArgs["TeamsAppId"] = $TeamsAppId }
  if ($PrivacyUrl) { $pkgArgs["PrivacyUrl"] = $PrivacyUrl }
  if ($TermsOfUseUrl) { $pkgArgs["TermsOfUseUrl"] = $TermsOfUseUrl }
  if ($ContactEmail) { $pkgArgs["ContactEmail"] = $ContactEmail }
  if ($hasSso) { $pkgArgs["McpServerUrl"] = $mcpServerUrl; $pkgArgs["McpAuthConfigId"] = $McpAuthConfigId }
  $teamsResult = & $TeamsPackageScript @pkgArgs -WhatIf:$script:IsWhatIf
  if ($script:IsWhatIf) { Write-Info "Teams app id $($teamsResult.TeamsAppId), version $teamsVersion (package not written in what-if)." }
} else {
  Write-Info "Skipped: the web app registration doesn't exist yet (what-if)."
}

# ====================================================================================================
# Optional: Copilot Studio agent
# ====================================================================================================
$copilotStudio = $null
if ($IncludeCopilotStudio) {
  Write-Step "Copilot Studio agent"
  $csOut = Join-Path $OutDir "copilot-studio"
  $envArgs = @($(if ($PowerPlatformEnvironment) { "--environment"; $PowerPlatformEnvironment }))
  if (-not $hasPac) {
    Write-Hint "pac not found; skipped. Install the Power Platform CLI and run 'pac auth create', then re-run with -IncludeCopilotStudio."
  } else {
    & pac org who @envArgs *> $null
    if ($LASTEXITCODE -ne 0) {
      Write-Hint "pac is not signed in to the target environment. Run: pac auth create --environment <environment url>   then re-run."
    } else {
      $list = (& pac copilot list @envArgs 2>&1) -join "`n"
      $agentExists = $list -match "(?im)\b$([regex]::Escape($CopilotStudioSchemaName))\b"
      Write-Info "Agent '$CopilotStudioSchemaName' $(if ($agentExists) { 'exists: clone, update topics/instructions, push, publish' } else { 'not found: create it with pac copilot init, then push and publish' })"
      if (Test-ShouldProcess -Target "Copilot Studio agent $CopilotStudioSchemaName" -Action "Fill placeholders, push and publish") {
        # 1. Filled, tenant-specific copy of the source (never edit agents/ in place).
        $src = Join-Path $csOut "source"
        if (Test-Path $src) { Remove-Item -Recurse -Force $src }
        Copy-Item -Recurse -Path (Join-Path $RepoRoot "agents/copilot-studio/workwrapped") -Destination $src
        $held = Join-Path $csOut "held-back-topics"
        Get-ChildItem -Path $src -Recurse -File -Include *.yml, *.yaml, *.json | ForEach-Object {
          $t = Get-Content -Raw $_.FullName
          $n = $t.Replace("YOUR-WEB-HOST", $webHost).Replace("{{WW_MCP_HOST}}", $mcpHost).Replace("{{WW_API_CLIENT_ID}}", $ApiClientId).Replace("{{WW_TENANT_ID}}", $TenantId)
          if ($ConnectorClientId) { $n = $n.Replace("{{WW_CONNECTOR_CLIENT_ID}}", $ConnectorClientId) }
          if ($PreferencesFlowId) { $n = $n.Replace("{{WW_PREFERENCES_FLOW_ID}}", $PreferencesFlowId) }
          if ($n -ne $t) { Set-Content -Path $_.FullName -Value $n -Encoding utf8NoBOM -NoNewline }
        }
        # Topics that still reference an unbuilt flow are held back (they would fail to save).
        New-Item -ItemType Directory -Force -Path $held | Out-Null
        Get-ChildItem (Join-Path $src "topics") -Filter *.mcs.yml | Where-Object { (Get-Content -Raw $_.FullName) -match '\{\{WW_' } | ForEach-Object {
          Move-Item $_.FullName (Join-Path $held $_.Name) -Force
          Write-Hint "Held back topic $($_.Name) (needs -PreferencesFlowId)."
        }
        # 2. A sync workspace connected to the environment.
        $stamp = Get-Date -Format "yyyyMMddHHmmss"
        $wsRoot = Join-Path $csOut "sync-$stamp"
        New-Item -ItemType Directory -Force -Path $wsRoot | Out-Null
        if ($agentExists) {
          Invoke-Native (@("pac", "copilot", "clone", "--bot", $CopilotStudioSchemaName, "--output-dir", $wsRoot) + $envArgs) "pac copilot clone"
          $ws = Get-ChildItem -Path $wsRoot -Directory | Where-Object { Test-Path (Join-Path $_.FullName ".mcs") } | Select-Object -First 1
          if (-not $ws) { throw "pac copilot clone did not produce a workspace under $wsRoot." }
          $wsPath = $ws.FullName
        } else {
          # init only creates the agent in Dataverse when --environment is given ("bootstrap" mode).
          if (-not $PowerPlatformEnvironment) { throw "Creating the Copilot Studio agent needs -PowerPlatformEnvironment <environment url or id>." }
          $wsPath = Join-Path $wsRoot "WorkWrapped"
          Invoke-Native @("pac", "copilot", "init", "--name", "WorkWrapped", "--publisher-prefix", "ww", "--schema-name", $CopilotStudioSchemaName, "--project-dir", $wsPath, "--environment", $PowerPlatformEnvironment) "pac copilot init"
        }
        # 3. Overlay instructions + topics, push, publish.
        Copy-Item (Join-Path $src "agent.mcs.yml") (Join-Path $wsPath "agent.mcs.yml") -Force
        New-Item -ItemType Directory -Force -Path (Join-Path $wsPath "topics") | Out-Null
        Copy-Item (Join-Path $src "topics/*.mcs.yml") (Join-Path $wsPath "topics") -Force
        Invoke-Native @("pac", "copilot", "push", "--project-dir", $wsPath) "pac copilot push"
        Invoke-Native (@("pac", "copilot", "publish", "--bot", $CopilotStudioSchemaName) + $envArgs) "pac copilot publish"
        Write-Ok "Copilot Studio agent pushed and published (workspace: $wsPath)"
        $copilotStudio = [ordered]@{ schemaName = $CopilotStudioSchemaName; environment = $PowerPlatformEnvironment; workspace = $wsPath; connectorFiles = (Join-Path $src "connector") }
      }
    }
  }
}

# ====================================================================================================
# Summary
# ====================================================================================================
$consentUrls = [ordered]@{
  web = "https://login.microsoftonline.com/$TenantId/adminconsent?client_id=$WebClientId"
  api = "https://login.microsoftonline.com/$TenantId/adminconsent?client_id=$ApiClientId"
}
if ($ConnectorClientId) { $consentUrls["connector"] = "https://login.microsoftonline.com/$TenantId/adminconsent?client_id=$ConnectorClientId" }
if (-not $oboSecretExpires -and $ApiClientId -and $ApiClientId -ne $PlannedId) {
  $end = Invoke-AzValue -Arguments @("ad", "app", "credential", "list", "--id", $ApiClientId, "--query", "sort_by([?starts_with(displayName || '', 'ww-obo-')], &endDateTime)[-1].endDateTime") -AllowFailure
  if ($end -and $end -ne "None") { $oboSecretExpires = [datetime]$end }
}

Write-Host ""
if ($script:IsWhatIf) {
  Write-Host "What-if complete: nothing was created or changed." -ForegroundColor Cyan
  Write-Host "Run again without -WhatIf to deploy." -ForegroundColor Cyan
  return
}

$deployment = [ordered]@{
  schemaVersion = 1
  deployedAt    = (Get-Date).ToUniversalTime().ToString("o")
  tenantId      = $TenantId
  name          = $Name
  azure         = [ordered]@{
    subscriptionId       = $SubscriptionId
    subscriptionName     = $subName
    resourceGroup        = $ResourceGroup
    location             = $Location
    staticWebAppLocation = $StaticWebAppLocation
    sku                  = $Sku
    staticWebAppName     = $StaticWebAppName
    planName             = $PlanName
    mcpAppName           = $McpAppName
  }
  web           = [ordered]@{ origin = $webOrigin; defaultHost = $webDefaultHost; config = $runtimeConfig }
  mcp           = [ordered]@{ url = $mcpServerUrl; origin = $mcpOrigin }
  entra         = [ordered]@{
    webClientId           = $WebClientId
    apiClientId           = $ApiClientId
    connectorClientId     = $ConnectorClientId
    apiScope              = $apiScope
    copilotSsoApplicationIdUri = $(if ($hasSso) { $CopilotSsoApplicationIdUri } else { "" })
    adminConsentUrls      = $consentUrls
    adminOnlyScopes       = @($(if ($reg) { $reg.AdminOnlyScopes }))
    oboSecretExpiresOn    = $(if ($oboSecretExpires) { ([datetime]$oboSecretExpires).ToUniversalTime().ToString("yyyy-MM-dd") } else { $null })
    options               = [ordered]@{ includeTeamsChannels = [bool]$IncludeTeamsChannels; includeTranscripts = [bool]$IncludeTranscripts; metadataOnly = [bool]$MetadataOnly; enableCopilotChatApi = [bool]$EnableCopilotChatApi; useAppFolder = [bool]$UseAppFolder; enableNotificationOutbox = [bool]$EnableNotificationOutbox }
  }
  artifacts     = [ordered]@{ source = $artifactSource; version = $releaseVersion }
  teamsApp      = [ordered]@{
    package       = $teamsZip
    id            = $(if ($teamsResult) { $teamsResult.TeamsAppId } else { $null })
    version       = $teamsVersion
    includesAgent = $(if ($teamsResult) { $teamsResult.IncludesAgent } else { $false })
    inputsHash    = $teamsInputsHash
  }
  copilotStudio = $copilotStudio
  health        = [ordered]@{ checked = -not $SkipHealthCheck; failures = @($script:HealthFailures) }
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$deployment | ConvertTo-Json -Depth 10 | Set-Content -Path $StatePath -Encoding utf8NoBOM

Write-Host "WorkWrapped is deployed." -ForegroundColor Green
Write-Host ""
Write-Host "  Web app        $webOrigin/"
Write-Host "  MCP server     $mcpServerUrl"
Write-Host "  Teams app      $teamsZip  (version $teamsVersion$(if ($teamsResult -and $teamsResult.IncludesAgent) { ', includes the Copilot agent' }))"
Write-Host "  Azure          $ResourceGroup in $subName ($Sku MCP plan, Free Static Web App)"
Write-Host "  Summary file   $StatePath (no secrets)"
Write-Host ""
Write-Host "Next steps" -ForegroundColor Cyan
Write-Host "  1. Admin consent - a Cloud Application Administrator (or Privileged Role Administrator$(if ($EnableNotificationOutbox) { ', required for Sites.Selected' })) reviews and approves:"
foreach ($k in $consentUrls.Keys) { Write-Host "       $($k.PadRight(9)) $($consentUrls[$k])" }
Write-Host "     Needed in practice: Microsoft's default consent policy doesn't let staff consent to mail, calendar, chat or files access themselves."
if ($reg -and $reg.AdminOnlyScopes) { Write-Host "     Always admin-only: $($reg.AdminOnlyScopes -join ', ')." }
Write-Host "  2. Try it yourself: open $webOrigin/ and sign in."
Write-Host "  3. Roll out to staff (Teams Administrator):"
Write-Host "       Teams admin center > Teams apps > Manage apps > Upload new app > $([System.IO.Path]::GetFileName($teamsZip))"
Write-Host "       then Teams apps > Setup policies > (a policy for your pilot group) > Installed apps + Pinned apps > add WorkWrapped."
Write-Host "     Or simply share $webOrigin/ with staff."
if (-not ($teamsResult -and $teamsResult.IncludesAgent)) {
  Write-Host "  4. Optional - WorkWrapped in Microsoft 365 Copilot: in the Teams Developer Portal (Tools > Microsoft Entra SSO"
  Write-Host "     client ID registration) register Base URL $mcpServerUrl, client ID $ApiClientId, scope $apiScope;"
  Write-Host "     then re-run with -McpAuthConfigId <registration id> -CopilotSsoApplicationIdUri <application id uri>."
}
if ($oboSecretExpires) { Write-Host "  The MCP server's OBO secret expires on $(([datetime]$oboSecretExpires).ToString('yyyy-MM-dd')): re-run with -RotateOboSecret before then." }
if ($IncludeCopilotStudio -and $copilotStudio) {
  Write-Host "  Copilot Studio: add the MCP tool in the portal (Tools > Add a tool > Model Context Protocol, URL $mcpServerUrl, OAuth 2.0 manual,"
  Write-Host "     client id $ConnectorClientId - create its client secret in the Entra admin center and paste it there; scopes $apiScope offline_access)."
}
Write-Host ""
Write-Host "Full guide: docs/deployment.md"
if ($script:HealthFailures.Count -gt 0) {
  Write-Host ""
  Write-Host "Some health checks failed:" -ForegroundColor Yellow
  foreach ($f in $script:HealthFailures) { Write-Host "  - $f" -ForegroundColor Yellow }
  Write-Host "  See 'Troubleshooting' in docs/deployment.md. A cold F1 instance can take several minutes; re-running is safe." -ForegroundColor Yellow
  exit 1
}
