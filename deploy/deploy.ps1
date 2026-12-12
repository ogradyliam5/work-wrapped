#requires -Version 7.2
<#
.SYNOPSIS
  Deploys (or upgrades) WorkWrapped into your own Azure subscription and Microsoft 365 tenant.

.DESCRIPTION
  Deploys `infra/main.bicep` with `az deployment group create` (Free, Team or Organisation tiers).
  Run it via the one-line Cloud Shell installer (`deploy/install.ps1`), or directly in Azure Cloud
  Shell (PowerShell) or locally with PowerShell 7 and the Azure CLI:

    git clone https://github.com/ogradyliam5/work-wrapped.git
    cd work-wrapped
    git checkout <release tag>            # the template and the package it runs come from one release
    ./deploy/deploy.ps1 -WhatIf           # see what it would do
    ./deploy/deploy.ps1 -Tier team

  What it does (running it again upgrades in place; nothing is duplicated, and every value you don't
  pass, such as the region, custom domain and Copilot add-on, is kept from the last deployment):
    1. Preflight  - Azure CLI and Bicep, sign-in, tenant, subscription; warns about what a 0.x WorkWrapped
                    left behind (app registrations found by display name, a Static Web App, the old
                    <name>-mcp-* server app with its client secret) and prints the commands to remove
                    them (it never deletes anything).
    2. Deploy     - resource group, then infra/main.bicep: one App Service (sized by -Tier) running the
                    release package, its managed identity and the WorkWrapped app registration
                    (Microsoft Graph Bicep extension; no client secret anywhere).
    3. Check      - waits for the app to answer, then saves the Teams app package it builds.
    4. Next steps - the admin consent link first, then the app's address, the Teams package and,
                    with -CopilotAddOn, the single sign-on step.

  The template never grants admin consent and holds no secrets. The export-link key is created by the
  server on its own storage. deploy/out/deployment.json keeps the non-secret outputs.

  Full guide: docs/deployment.md

.EXAMPLE
  ./deploy/deploy.ps1 -WhatIf

.EXAMPLE
  ./deploy/deploy.ps1 -Tier organisation -Location uksouth -CopilotAddOn

.EXAMPLE
  # Change only the size: the region, custom domain and Copilot add-on stay as they are
  ./deploy/deploy.ps1 -Tier organisation

.EXAMPLE
  # Finish the Copilot add-on with the values the Teams Developer Portal gave (see docs/deployment.md)
  ./deploy/deploy.ps1 -CopilotAddOn -CopilotSsoApplicationIdUri <application id uri> -CopilotAuthConfigId <registration id>
#>
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingWriteHost', '', Justification = 'Interactive console output for the person deploying')]
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSShouldProcess', '', Justification = 'Test-ShouldProcess forwards to the script-level PSCmdlet')]
[CmdletBinding(SupportsShouldProcess)]
param(
  # free (App Service F1, no cost), team (B1, always on) or organisation (P0v3, autoscale 1-3, Table storage)
  [ValidateSet("free", "team", "organisation")]
  [string] $Tier = "free",
  # Add WorkWrapped to Microsoft 365 Copilot chat (server builds); needs one single sign-on step afterwards
  [switch] $CopilotAddOn,
  # Short name for the resources and the app registration (lowercase letters, digits and hyphens)
  [ValidatePattern('^[a-z0-9][a-z0-9-]{1,18}[a-z0-9]$')]
  [string] $Name = "workwrapped",
  # Azure region
  [string] $Location = "westeurope",
  # Resource group (created if missing). Default: rg-<Name>
  [string] $ResourceGroup,
  # Release whose package to run: a tag such as v1.2.0, or "latest". Default: the package the template names
  [string] $ReleaseTag,
  [string] $Repository = "ogradyliam5/work-wrapped",
  [string] $SubscriptionId,
  # Team and above: a custom domain whose CNAME and asuid TXT records already exist
  [string] $CustomDomain = "",
  # Copilot add-on, after the single sign-on step in the Teams Developer Portal
  [string] $CopilotSsoApplicationIdUri = "",
  [string] $CopilotAuthConfigId = "",
  # Don't ask for confirmation
  [switch] $Yes,
  [switch] $SkipHealthCheck,
  [string] $OutDir
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$script:Cmdlet = $PSCmdlet
$script:IsWhatIf = [bool]$WhatIfPreference
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Template = Join-Path $RepoRoot "infra/main.bicep"
if (-not $OutDir) { $OutDir = Join-Path $PSScriptRoot "out" }
$OutDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
if (-not $ResourceGroup) { $ResourceGroup = "rg-$Name" }
$DeploymentName = "workwrapped-$Name"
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

# Azure Cloud Shell signs the Azure CLI in by itself, and `az account show` marks that account with
# user.cloudShellID. Microsoft Graph refuses that sign-in for app registrations (Authorization_RequestDenied,
# even for a Global Administrator), while a sign-in the admin does with `az login` is accepted.
function Test-CloudShellAutoSignIn {
  param($Account)
  if ($null -eq $Account) { return $false }
  $user = $Account.PSObject.Properties["user"]
  if ($null -eq $user -or $null -eq $user.Value) { return $false }
  $flag = $user.Value.PSObject.Properties["cloudShellID"]
  return ($null -ne $flag -and $flag.Value -eq $true)
}

function Invoke-AzJson {
  $azArgs = @($args)
  $out = & az @azArgs --only-show-errors -o json
  if ($LASTEXITCODE -ne 0) { throw "az $($azArgs[0..([Math]::Min(3, $azArgs.Count - 1))] -join ' ') failed (exit $LASTEXITCODE)." }
  $text = ($out -join "`n")
  if ([string]::IsNullOrWhiteSpace($text)) { return $null }
  return $text | ConvertFrom-Json -Depth 50
}

# Like Invoke-AzJson, but $null (and no error output) when az fails or finds nothing, e.g. a deployment that doesn't exist.
function Invoke-AzJsonOrNull {
  $azArgs = @($args)
  $out = & az @azArgs --only-show-errors -o json 2>$null
  if ($LASTEXITCODE -ne 0) { return $null }
  $text = ($out -join "`n").Trim()
  if (-not $text -or $text -eq "null") { return $null }
  return $text | ConvertFrom-Json -Depth 50
}

function Invoke-AzValue {
  param([Parameter(Mandatory)] [string[]] $Arguments, [switch] $AllowFailure)
  $out = & az @Arguments --only-show-errors -o tsv 2>$null
  if ($LASTEXITCODE -ne 0) {
    if ($AllowFailure) { return "" }
    throw "az $($Arguments[0..([Math]::Min(3, $Arguments.Count - 1))] -join ' ') failed (exit $LASTEXITCODE)."
  }
  return (($out -join "`n").Trim())
}

function Get-Output($Outputs, [string] $Key, $Default = "") {
  if ($null -eq $Outputs -or -not $Outputs.PSObject.Properties[$Key]) { return $Default }
  $v = $Outputs.$Key.value
  if ($null -eq $v) { return $Default }
  return $v
}

# What a redeployment keeps. Every template value the admin didn't pass comes from the last deployment of
# this template (one with a tier parameter: a 0.x deployment's values, such as its single sign-on URI, belong
# to the old registrations), else the region from the existing resource group, else the script's default.
# Without this, "-Tier organisation" alone would put the region back to the default (Azure refuses to move
# resources that exist) and drop the custom domain, the Copilot add-on and its single sign-on values.
# The package is not kept: the checked-out release's template names its own (or -ReleaseTag does).
function Resolve-DeploymentValues {
  param(
    # Every value as given or defaulted, by script parameter name
    [Parameter(Mandatory)] [System.Collections.IDictionary] $Current,
    # The parameters given on the command line
    [string[]] $Passed = @(),
    # properties.parameters of the last deployment ({ "tier": { "value": ... }, ... }), or $null
    $Previous,
    # The existing resource group's region, or ""
    [string] $GroupLocation = ""
  )
  $templateName = [ordered]@{
    Tier                       = "tier"
    Location                   = "location"
    CopilotAddOn               = "copilotAddOn"
    CustomDomain               = "customDomain"
    CopilotSsoApplicationIdUri = "copilotSsoApplicationIdUri"
    CopilotAuthConfigId        = "copilotAuthConfigId"
  }
  $ofThisTemplate = $null -ne $Previous -and $null -ne $Previous.PSObject.Properties["tier"]
  $values = [ordered]@{}
  foreach ($key in $Current.Keys) { $values[$key] = $Current[$key] }
  $carried = @()
  foreach ($key in $templateName.Keys) {
    if ($Passed -contains $key) { continue }
    $last = if ($ofThisTemplate) { $Previous.PSObject.Properties[$templateName[$key]] } else { $null }
    if ($last -and $null -ne $last.Value -and $last.Value.PSObject.Properties["value"] -and $null -ne $last.Value.value) {
      $values[$key] = $last.Value.value
      if ("$($last.Value.value)" -ne "") { $carried += [pscustomobject]@{ Name = $key; Value = $last.Value.value; From = "the last deployment" } }
    } elseif ($key -eq "Location" -and $GroupLocation) {
      $values[$key] = $GroupLocation
      $carried += [pscustomobject]@{ Name = $key; Value = $GroupLocation; From = "the resource group's region" }
    }
  }
  return [pscustomobject]@{ Values = $values; Carried = $carried }
}

# 0.x ran the server as its own App Service app, <name>-mcp-<6 characters>, on the plan this version reuses.
function Select-LegacyServerApp {
  param([Parameter(Mandatory)] [string] $Name, [string[]] $SiteName = @())
  $pattern = "^$([regex]::Escape($Name))-mcp-[a-z0-9]{6}$"
  return @($SiteName | Where-Object { $_ -cmatch $pattern })
}

function Wait-Http {
  param([string] $Url, [scriptblock] $Check, [int] $TimeoutSeconds = 600, [string] $What)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $last = "no response"
  do {
    try {
      $resp = Invoke-WebRequest -Uri $Url -SkipHttpErrorCheck -TimeoutSec 30 -ErrorAction Stop
      if (& $Check $resp) { return $resp }
      $last = "HTTP $($resp.StatusCode)"
    } catch { $last = $_.Exception.Message }
    Start-Sleep -Seconds 10
  } while ((Get-Date) -lt $deadline)
  Write-Hint "$What didn't answer within $TimeoutSeconds s ($last). A first start on Free can take several minutes; running the script again is safe."
  return $null
}

# ====================================================================================================
# 1. Preflight
# ====================================================================================================
Write-Step "1/4 Preflight"
if ($script:IsWhatIf) { Write-Info "What-if mode: nothing will be created or changed." }

if (-not (Get-Command az -ErrorAction SilentlyContinue)) { throw "Azure CLI (az) is required. Azure Cloud Shell has it; locally see https://aka.ms/azcli." }
$azVersion = (Invoke-AzJson version).'azure-cli'
if ([version]$azVersion -lt [version]"2.70.0") { throw "Azure CLI $azVersion is too old; 2.70 or newer is required (az upgrade)." }
Write-Ok "Azure CLI $azVersion"
# The Microsoft Graph Bicep extension needs Bicep 0.36.1 or newer.
$bicepText = (& az bicep version 2>&1) -join " "
if ($bicepText -match '(\d+\.\d+\.\d+)' -and [version]$Matches[1] -ge [version]"0.36.1") { Write-Ok "Bicep $($Matches[1])" }
elseif (Test-ShouldProcess -Target "Azure CLI" -Action "Install or upgrade Bicep (needs 0.36.1+ for the Microsoft Graph extension)") {
  & az bicep upgrade --only-show-errors 2>$null
  if ($LASTEXITCODE -ne 0) { & az bicep install --only-show-errors; if ($LASTEXITCODE -ne 0) { throw "Couldn't install Bicep (az bicep install)." } }
}

$account = $null
try { $account = Invoke-AzJson account show } catch { $account = $null }
if (-not $account) { throw "Azure CLI is not signed in. Run: az login --use-device-code   and then run this again." }
$TenantId = $account.tenantId
if ((Test-CloudShellAutoSignIn -Account $account) -and -not $script:IsWhatIf) {
  Write-Hint "Azure Cloud Shell signed you in automatically, and Microsoft Graph doesn't accept that sign-in for"
  Write-Hint "creating the app registration. Sign in once more: open the page below, enter the code and choose"
  Write-Hint "the same account ($($account.user.name))."
  # No --only-show-errors here: az prints the device code as a warning. The environment variable (for this
  # call only) skips az's subscription picker; the subscription is chosen below.
  $pickerBefore = $env:AZURE_CORE_LOGIN_EXPERIENCE_V2
  $env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = "off"
  try { & az login --use-device-code --tenant $TenantId -o none }
  finally { $env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = $pickerBefore }
  if ($LASTEXITCODE -ne 0) { throw "The sign-in didn't complete. Run: az login --use-device-code   and then run this again." }
  $account = Invoke-AzJson account show
  $TenantId = $account.tenantId
}
Write-Ok "Signed in as $($account.user.name) to tenant $TenantId"

if (-not $SubscriptionId) {
  $subs = @(Invoke-AzJson account list --query "[?tenantId=='$TenantId' && state=='Enabled'].{id:id,name:name,isDefault:isDefault}")
  if ($subs.Count -eq 0) { throw "No enabled Azure subscription in tenant $TenantId. WorkWrapped needs one (the Free tier costs nothing)." }
  if ($subs.Count -eq 1) { $SubscriptionId = $subs[0].id }
  elseif (Test-Interactive) {
    Write-Info "Choose the Azure subscription to deploy into:"
    for ($i = 0; $i -lt $subs.Count; $i++) { Write-Info ("  [{0}] {1} ({2}){3}" -f ($i + 1), $subs[$i].name, $subs[$i].id, $(if ($subs[$i].isDefault) { "  <- current" } else { "" })) }
    $default = [Math]::Max(1, ([array]::IndexOf(@($subs.isDefault), $true) + 1))
    $choice = Read-Host "    Number [$default]"
    if (-not $choice) { $choice = $default }
    if ($choice -notmatch '^\d+$' -or [int]$choice -lt 1 -or [int]$choice -gt $subs.Count) { throw "Invalid choice '$choice'." }
    $SubscriptionId = $subs[[int]$choice - 1].id
  } else { $SubscriptionId = $account.id }
}
$Sub = @("--subscription", $SubscriptionId)
$subName = Invoke-AzValue -Arguments (@("account", "show", "--query", "name") + $Sub)
Write-Ok "Subscription: $subName"

foreach ($provider in "Microsoft.Web", "Microsoft.ManagedIdentity") {
  $state = Invoke-AzValue -Arguments (@("provider", "show", "-n", $provider, "--query", "registrationState") + $Sub) -AllowFailure
  if ($state -ne "Registered" -and (Test-ShouldProcess -Target "subscription $subName" -Action "Register resource provider $provider")) {
    & az provider register -n $provider --wait --only-show-errors @Sub
    if ($LASTEXITCODE -ne 0) { throw "Registering $provider failed." }
  }
}

# App registrations from the earlier WorkWrapped scripts (found by display name). The template now keeps
# one registration keyed by uniqueName; it never adopts or deletes these.
$suffix = if ($Name -eq "workwrapped") { "" } else { " ($Name)" }
$legacy = @()
foreach ($displayName in "WorkWrapped Web$suffix", "WorkWrapped API$suffix", "WorkWrapped Copilot Connector$suffix") {
  $ids = Invoke-AzValue -Arguments @("ad", "app", "list", "--display-name", $displayName, "--query", "[?displayName=='$displayName'].appId") -AllowFailure
  foreach ($id in @($ids -split "\s+" | Where-Object { $_ })) { $legacy += [pscustomobject]@{ Name = $displayName; AppId = $id } }
}
if ($legacy.Count -gt 0) {
  Write-Hint "Found app registrations an earlier WorkWrapped script created by display name:"
  foreach ($l in $legacy) { Write-Hint "  '$($l.Name)' ($($l.AppId))" }
  Write-Hint "This version creates one registration ('WorkWrapped$suffix') that it finds again by its uniqueName, so these"
  Write-Hint "are no longer used. Nothing is deleted. Once the new deployment works, remove them yourself:"
  foreach ($l in $legacy) { Write-Hint "  az ad app delete --id $($l.AppId)" }
}

$rgExists = (Invoke-AzValue -Arguments (@("group", "exists", "-n", $ResourceGroup) + $Sub)) -eq "true"
if ($rgExists) {
  $oldSwa = Invoke-AzValue -Arguments (@("staticwebapp", "list", "-g", $ResourceGroup, "--query", "[].name") + $Sub) -AllowFailure
  if ($oldSwa) { Write-Hint "The resource group still has a Static Web App from an earlier version ($($oldSwa -replace '\s+', ', ')); it's no longer used. Delete it when you're ready: az staticwebapp delete -g $ResourceGroup -n <name>" }
  $siteNames = (Invoke-AzValue -Arguments (@("webapp", "list", "-g", $ResourceGroup, "--query", "[].name") + $Sub) -AllowFailure) -split "\s+" | Where-Object { $_ }
  $oldServers = @(Select-LegacyServerApp -Name $Name -SiteName $siteNames)
  if ($oldServers.Count -gt 0) {
    Write-Hint "The resource group still has the server app an earlier version created: $($oldServers -join ', ')."
    Write-Hint "This version doesn't use it, but it keeps running on the same plan (asp-$Name), sharing its capacity (on Free, its daily"
    Write-Hint "CPU minutes), and its settings still hold the old client secret (WW_ENTRA_CLIENT_SECRET). Nothing is deleted."
    Write-Hint "Once the new deployment works, delete it:"
    foreach ($old in $oldServers) { Write-Hint "  az webapp delete -g $ResourceGroup -n $old" }
  }
}

# A redeployment keeps what was set last time (see Resolve-DeploymentValues): the newest deployment of
# this template for this name in the group (portal or script), falling back to workwrapped-<name>.
$previous = $null
$groupLocation = ""
if ($rgExists) {
  $groupLocation = Invoke-AzValue -Arguments (@("group", "show", "-n", $ResourceGroup, "--query", "location") + $Sub) -AllowFailure
  $previous = Invoke-AzJsonOrNull deployment group list -g $ResourceGroup --query "sort_by([?properties.parameters.tier && properties.parameters.name.value=='$Name'], &properties.timestamp)[-1].properties.parameters" @Sub
  if ($null -eq $previous -or $null -eq $previous.PSObject.Properties["tier"]) {
    $previous = Invoke-AzJsonOrNull deployment group show -g $ResourceGroup -n $DeploymentName --query properties.parameters @Sub
  }
}
$given = [ordered]@{
  Tier                       = $Tier
  Location                   = $Location
  CopilotAddOn               = [bool]$CopilotAddOn
  CustomDomain               = $CustomDomain
  CopilotSsoApplicationIdUri = $CopilotSsoApplicationIdUri
  CopilotAuthConfigId        = $CopilotAuthConfigId
}
$resolved = Resolve-DeploymentValues -Current $given -Passed @($PSBoundParameters.Keys) -Previous $previous -GroupLocation $groupLocation
$Tier = $resolved.Values.Tier
$Location = $resolved.Values.Location
$CopilotAddOn = [bool]$resolved.Values.CopilotAddOn
$CustomDomain = $resolved.Values.CustomDomain
$CopilotSsoApplicationIdUri = $resolved.Values.CopilotSsoApplicationIdUri
$CopilotAuthConfigId = $resolved.Values.CopilotAuthConfigId

$packageUrl = ""
if ($ReleaseTag) {
  $packageUrl = if ($ReleaseTag -eq "latest") { "https://github.com/$Repository/releases/latest/download/workwrapped-app.zip" } else { "https://github.com/$Repository/releases/download/$ReleaseTag/workwrapped-app.zip" }
}
if ($CustomDomain -and $Tier -eq "free") { Write-Hint "Custom domains need -Tier team or above; the custom domain ($CustomDomain) is ignored on Free." }
if (($CopilotSsoApplicationIdUri -or $CopilotAuthConfigId) -and -not $CopilotAddOn) { Write-Hint "The Copilot single sign-on values (-CopilotSsoApplicationIdUri, -CopilotAuthConfigId) only apply with -CopilotAddOn." }

Write-Step "Plan"
Write-Info "Tenant          $TenantId"
Write-Info "Subscription    $subName"
Write-Info "Resource group  $ResourceGroup ($(if ($rgExists) { 'exists' } else { 'new' }))"
Write-Info "Region          $Location"
Write-Info "Size            $Tier$(switch ($Tier) { 'free' { ' (App Service F1, no cost)' } 'team' { ' (App Service B1, about $13 a month)' } default { ' (App Service P0v3 with autoscale 1-3, about $60-$180 a month)' } })"
Write-Info "Copilot add-on  $(if ($CopilotAddOn) { 'on' } else { 'off' })"
Write-Info "Package         $(if ($packageUrl) { $packageUrl } else { 'the release named in infra/main.bicep' })"
if ($CustomDomain -and $Tier -ne "free") { Write-Info "Custom domain   $CustomDomain" }
if (@($resolved.Carried).Count -gt 0) {
  Write-Info "Kept as they are (not passed this time; pass the parameter to change one):"
  foreach ($kept in $resolved.Carried) {
    $shown = if ($kept.Value -is [bool]) { if ($kept.Value) { "on" } else { "off" } } else { $kept.Value }
    Write-Info ("  -{0,-27} {1}  (from {2})" -f $kept.Name, $shown, $kept.From)
  }
}

if (-not $script:IsWhatIf -and -not $Yes -and (Test-Interactive)) {
  $answer = Read-Host "    Proceed? [y/N]"
  if ($answer -notmatch '^(y|yes)$') { Write-Info "Cancelled; nothing was changed."; return }
}

# ====================================================================================================
# 2. Deploy the template
# ====================================================================================================
Write-Step "2/4 Deploy infra/main.bicep"
$params = @("name=$Name", "location=$Location", "tier=$Tier", "copilotAddOn=$(([bool]$CopilotAddOn).ToString().ToLowerInvariant())")
if ($packageUrl) { $params += "packageUrl=$packageUrl" }
if ($CustomDomain -and $Tier -ne "free") { $params += "customDomain=$CustomDomain" }
if ($CopilotAddOn -and $CopilotSsoApplicationIdUri) { $params += "copilotSsoApplicationIdUri=$CopilotSsoApplicationIdUri" }
if ($CopilotAddOn -and $CopilotAuthConfigId) { $params += "copilotAuthConfigId=$CopilotAuthConfigId" }

$outputs = $null
if ($script:IsWhatIf) {
  if ($rgExists) {
    Write-Info "What-if for $ResourceGroup (Azure resources only: what-if can't show Microsoft Graph resources):"
    & az deployment group what-if -g $ResourceGroup -n $DeploymentName --template-file $Template --parameters @params --result-format ResourceIdOnly --only-show-errors @Sub | Out-Host
    if ($LASTEXITCODE -ne 0) { Write-Hint "what-if failed (exit $LASTEXITCODE)." }
  } else {
    Write-Info "What if: would create resource group $ResourceGroup in $Location and deploy the App Service plan, the app, its managed identity and the WorkWrapped app registration."
  }
} else {
  if (-not $rgExists -and (Test-ShouldProcess -Target $ResourceGroup -Action "Create resource group in $Location")) {
    Invoke-AzJson group create -n $ResourceGroup -l $Location --tags app=workwrapped @Sub | Out-Null
    Write-Ok "Created resource group $ResourceGroup"
  }
  if (Test-ShouldProcess -Target $ResourceGroup -Action "Deploy infra/main.bicep ($Tier)") {
    $errFile = New-TemporaryFile
    try {
      $out = & az deployment group create -g $ResourceGroup -n $DeploymentName --template-file $Template --parameters @params --query "properties.outputs" --only-show-errors -o json @Sub 2> $errFile
      if ($LASTEXITCODE -ne 0) {
        $err = [string](Get-Content -Raw $errFile -ErrorAction SilentlyContinue)
        if ($err) { Write-Host $err.Trim() -ForegroundColor Red }
        if ($err -match 'SubscriptionIsOverQuotaForSku') {
          $tierHint = if ($Tier -eq "free") { " Try another -Location (e.g. northeurope, swedencentral, eastus2), use -Tier team (App Service B1, about €12 / `$13 a month), or request quota at https://aka.ms/azure-quota (Provider: App Service)." } else { " Try another -Location, or request quota at https://aka.ms/azure-quota (Provider: App Service)." }
          throw "SubscriptionIsOverQuotaForSku: This subscription has no App Service quota for '$Tier' in '$Location' (new subscriptions often have none in some regions).$tierHint"
        }
        if ($err -match 'Authorization_RequestDenied|Insufficient privileges') {
          throw "Creating the app registration was refused by Microsoft Graph. In Azure Cloud Shell this happens with its automatic sign-in, even for a Global Administrator: run  az login --use-device-code  and then run this again. Otherwise you need the Application Developer role (or a tenant that lets users register apps), or Application Administrator to update one someone else created."
        }
        throw "The deployment failed (exit $LASTEXITCODE); see the error above. Running the script again is safe."
      }
      $outputs = ($out -join "`n") | ConvertFrom-Json -Depth 20
    } finally { Remove-Item $errFile -ErrorAction SilentlyContinue }
    Write-Ok "Deployed"
  }
}

# ====================================================================================================
# 3. Check the app answers, and save its Teams package
# ====================================================================================================
Write-Step "3/4 Check"
$appUrl = Get-Output $outputs "appUrl"
$teamsZip = ""
if (-not $outputs) {
  Write-Info "Skipped (nothing was deployed)."
} elseif ($SkipHealthCheck) {
  Write-Info "Skipped (-SkipHealthCheck)."
} else {
  $health = Wait-Http -Url "$appUrl/healthz" -What "The app" -Check { param($r) $r.StatusCode -eq 200 -and ([string]$r.Content) -notmatch '"setupPending"\s*:\s*true' }
  if ($health) {
    Write-Ok "$appUrl/healthz answers"
    $config = Wait-Http -Url "$appUrl/config.json" -What "/config.json" -TimeoutSeconds 120 -Check { param($r) $r.StatusCode -eq 200 -and ([string]$r.Content) -match '"clientId"' }
    if ($config) { Write-Ok "/config.json names the app registration" }
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
    $teamsZip = Join-Path $OutDir "workwrapped-teams-app.zip"
    try {
      Invoke-WebRequest -Uri (Get-Output $outputs "teamsAppPackageUrl") -OutFile $teamsZip -TimeoutSec 60
      Write-Ok "Teams app package saved to $teamsZip"
    } catch {
      $teamsZip = ""
      Write-Hint "Couldn't download the Teams app package yet; get it later from $(Get-Output $outputs 'teamsAppPackageUrl')."
    }
  }
}

# ====================================================================================================
# 4. Next steps
# ====================================================================================================
Write-Host ""
if ($script:IsWhatIf) {
  Write-Host "What-if complete: nothing was created or changed. Run again without -WhatIf to deploy." -ForegroundColor Cyan
  return
}
if (-not $outputs) { return }

$deployment = [ordered]@{
  deployedAt         = (Get-Date).ToUniversalTime().ToString("o")
  resourceGroup      = $ResourceGroup
  tier               = $Tier
  copilotAddOn       = [bool]$CopilotAddOn
  appUrl             = $appUrl
  adminConsentUrl    = Get-Output $outputs "adminConsentUrl"
  teamsAppPackageUrl = Get-Output $outputs "teamsAppPackageUrl"
  clientId           = Get-Output $outputs "clientId"
  siteName           = Get-Output $outputs "siteName"
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$deployment | ConvertTo-Json -Depth 5 | Set-Content -Path (Join-Path $OutDir "deployment.json") -Encoding utf8NoBOM

Write-Host "WorkWrapped is deployed." -ForegroundColor Green
Write-Host ""
Write-Host "  1. Admin consent (a Cloud Application Administrator or Privileged Role Administrator opens this and approves):" -ForegroundColor Cyan
Write-Host "       $(Get-Output $outputs 'adminConsentUrl')"
Write-Host "     Needed in practice: Microsoft's default consent policy doesn't let people approve mail, calendar, chat or files access themselves."
Write-Host "  2. Try it: $appUrl/"
Write-Host "  3. Teams app: $(Get-Output $outputs 'teamsAppPackageUrl')"
if ($teamsZip) { Write-Host "       (also saved to $teamsZip)" }
Write-Host "       Teams admin center > Teams apps > Manage apps > Upload new app, then add it to a setup policy."
$next = Get-Output $outputs "copilotNextStep"
if ($CopilotAddOn -and $next) {
  $sso = Get-Output $outputs "copilotSsoRegistration" $null
  Write-Host "  4. Copilot add-on: register single sign-on at $next (Tools > Microsoft Entra SSO client ID registration) with" -ForegroundColor Cyan
  if ($sso) {
    Write-Host "       Base URL   $($sso.baseUrl)"
    Write-Host "       Client ID  $($sso.clientId)"
    Write-Host "       Scope      $($sso.scope)"
  }
  Write-Host "     then run again with -CopilotAddOn -CopilotSsoApplicationIdUri <Application ID URI> -CopilotAuthConfigId <registration ID>."
} elseif ($CopilotAddOn) {
  Write-Host "  4. Copilot add-on: single sign-on is set; the Teams app package now includes the WorkWrapped agent."
}
Write-Host ""
Write-Host "Full guide: docs/deployment.md"
