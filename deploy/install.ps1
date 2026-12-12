#requires -Version 7.2
<#
.SYNOPSIS
  Interactive Azure Cloud Shell installer for WorkWrapped.

.DESCRIPTION
  Paste this line into Azure Cloud Shell (PowerShell, https://shell.azure.com):

    irm https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.0.3/deploy/install.ps1 | iex

  It asks roughly how many people will use WorkWrapped and whether you want the Microsoft 365 Copilot
  add-on, recommends a tier (Free, Team or Organisation) with monthly cost estimates, downloads the
  pinned release's template and deploy/deploy.ps1, handles 0 Free (F1) quota by offering another
  region or Team, and prints adminConsentUrl, appUrl and teamsAppPackageUrl.

  To change tier, finish Copilot single sign-on, or pass options without prompts, invoke it with
  parameters (every option you don't pass is kept from the last deployment):

    & ([scriptblock]::Create((irm https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.0.3/deploy/install.ps1))) -Tier team
#>
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingWriteHost', '', Justification = 'Interactive console output for the person deploying')]
[CmdletBinding(SupportsShouldProcess)]
param(
  # Release tag whose template and package to deploy (pinned by `pnpm release:prepare`).
  [string] $Tag = "v1.0.3",
  [string] $Repository = "ogradyliam5/work-wrapped",
  # Optional pass-through parameters for deploy/deploy.ps1. Passing any of these skips the
  # interactive wizard and carries over every other value from the last deployment.
  [ValidateSet("", "free", "team", "organisation")]
  [string] $Tier = "",
  [switch] $CopilotAddOn,
  [ValidatePattern('^$|^[a-z0-9][a-z0-9-]{1,18}[a-z0-9]$')]
  [string] $Name = "",
  [string] $Location,
  [string] $ResourceGroup,
  [string] $ReleaseTag,
  [string] $SubscriptionId,
  [string] $CustomDomain,
  [string] $CopilotSsoApplicationIdUri,
  [string] $CopilotAuthConfigId,
  [switch] $Yes,
  [switch] $SkipHealthCheck,
  [string] $OutDir
)

function Get-RecommendedTier {
  param([Parameter(Mandatory)] [int] $Headcount)
  if ($Headcount -le 100) { return "free" }
  if ($Headcount -le 2000) { return "team" }
  return "organisation"
}

function Get-ReleaseFiles {
  return @(
    "deploy/deploy.ps1",
    "infra/main.bicep",
    "infra/bicepconfig.json",
    "infra/modules/app-registration-step2.bicep",
    "infra/modules/app-settings.bicep",
    "infra/modules/sni-binding.bicep"
  )
}

function Test-QuotaError {
  param([string] $Message)
  return $Message -match 'SubscriptionIsOverQuotaForSku|no App Service quota'
}

function Get-AlternateLocations {
  param([string] $CurrentLocation = "")
  $candidates = @("northeurope", "westeurope", "swedencentral", "uksouth", "eastus2", "westus2", "centralus")
  $norm = $CurrentLocation.Trim().ToLowerInvariant()
  return @($candidates | Where-Object { $_ -ne $norm })
}

function Test-InstallerInteractive {
  if ($env:CI -or $env:GITHUB_ACTIONS -eq "true" -or $env:TF_BUILD) { return $false }
  if (-not [Environment]::UserInteractive) { return $false }
  if ([Environment]::GetCommandLineArgs() | Where-Object { $_ -match '^-NonI' }) { return $false }
  return $true
}

$boundParams = @{}
foreach ($kv in $PSBoundParameters.GetEnumerator()) { $boundParams[$kv.Key] = $kv.Value }
$scriptDir = $PSScriptRoot
$isWhatIf = [bool]$WhatIfPreference

# Run inside a child scriptblock so strict mode and preferences do not leak into the caller's shell when piped to iex.
& {
  param(
    [hashtable] $Bound,
    [string] $ReleaseRef,
    [string] $Repo,
    [string] $LocalDir,
    [bool] $WhatIfMode
  )

  Set-StrictMode -Version Latest
  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue"

  $interactive = Test-InstallerInteractive
  $deployKeys = @(
    "Tier", "CopilotAddOn", "Name", "Location", "ResourceGroup", "ReleaseTag",
    "SubscriptionId", "CustomDomain", "CopilotSsoApplicationIdUri", "CopilotAuthConfigId",
    "Yes", "SkipHealthCheck", "OutDir"
  )
  $deployParams = [ordered]@{}
  foreach ($k in $deployKeys) {
    if (-not $Bound.ContainsKey($k)) { continue }
    if (($k -eq "Tier" -or $k -eq "Name") -and [string]::IsNullOrEmpty([string]$Bound[$k])) { continue }
    $deployParams[$k] = $Bound[$k]
  }
  if ($WhatIfMode) { $deployParams["WhatIf"] = $true }
  if ($Bound.ContainsKey("Repository")) { $deployParams["Repository"] = $Repo }

  $directOptionKeys = @("Tier", "CopilotAddOn", "Location", "CustomDomain", "CopilotSsoApplicationIdUri", "CopilotAuthConfigId", "Yes")
  $hasDirectOptions = @($directOptionKeys | Where-Object { $Bound.ContainsKey($_) }).Count -gt 0

  if ($interactive -and -not $hasDirectOptions) {
    Write-Host ""
    Write-Host "WorkWrapped ($ReleaseRef)" -ForegroundColor Cyan
    Write-Host "A private story of each person's working year in Microsoft 365, built in their own browser."
    Write-Host "This deploys one App Service, its managed identity and the WorkWrapped app registration into your tenant."
    Write-Host "There is no admin view and no client secret. Free costs nothing."
    Write-Host ""

    # 1. Headcount -> recommended tier
    $headcount = $null
    while ($null -eq $headcount) {
      $raw = (Read-Host "How many people will use it? [50]").Trim()
      if (-not $raw) { $headcount = 50; break }
      $digits = $raw -replace '[,\s_]', ''
      $parsed = 0
      if ([int]::TryParse($digits, [ref]$parsed) -and $parsed -ge 1) {
        $headcount = $parsed
      } else {
        Write-Host "  Enter a whole number of 1 or more (a rough number is fine)." -ForegroundColor Yellow
      }
    }

    # 2. Copilot add-on
    $copilotAnswer = (Read-Host "Add WorkWrapped to Microsoft 365 Copilot chat (optional)? [y/N]").Trim()
    $useCopilot = $copilotAnswer -match '^(y|yes)$'
    $ssoUri = ""
    $authConfigId = ""
    if ($useCopilot) {
      Write-Host "  The Copilot add-on needs one guided single sign-on step in the Teams Developer Portal after this deployment." -ForegroundColor DarkGray
      $haveSso = (Read-Host "  Already have the Teams Developer Portal SSO values from a first deployment? [y/N]").Trim()
      if ($haveSso -match '^(y|yes)$') {
        $ssoUri = (Read-Host "  Application ID URI (starts with api://)").Trim()
        $authConfigId = (Read-Host "  Microsoft Entra SSO registration ID").Trim()
      }
    }

    # 3. Tier selection (matching infra/createUiDefinition.json)
    $recommended = Get-RecommendedTier -Headcount $headcount
    $tierLabel = @{ free = "Free"; team = "Team"; organisation = "Organisation" }
    $tierIndex = @{ free = "1"; team = "2"; organisation = "3" }
    $defaultIdx = $tierIndex[$recommended]

    Write-Host ""
    Write-Host "For $headcount people we recommend $($tierLabel[$recommended])." -ForegroundColor Cyan
    Write-Host "Monthly estimates (730 h/month, prices vary by region; see https://azure.microsoft.com/pricing/calculator/):"
    Write-Host "  [1] Free          App Service F1   €0 / `$0 a month          Up to ~100 people; pauses when daily quota runs out, never bills"
    Write-Host "  [2] Team          App Service B1   ~€12 / ~`$13 a month      Up to ~2,000 people; always on, custom domains, several Copilot builds"
    Write-Host "  [3] Organisation  App Service P0v3 ~€56-€170 / ~`$60-`$180   2,000+ people; autoscale 1-3, Table storage for Copilot build progress"
    Write-Host ""

    $chosenTier = $null
    while (-not $chosenTier) {
      $pick = (Read-Host "Size [1=Free, 2=Team, 3=Organisation] [$defaultIdx]").Trim().ToLowerInvariant()
      if (-not $pick) { $chosenTier = $recommended; break }
      switch ($pick) {
        "1"            { $chosenTier = "free" }
        "free"         { $chosenTier = "free" }
        "2"            { $chosenTier = "team" }
        "team"         { $chosenTier = "team" }
        "3"            { $chosenTier = "organisation" }
        "organisation" { $chosenTier = "organisation" }
        "organization" { $chosenTier = "organisation" }
        default        { Write-Host "  Enter 1, 2 or 3 (or Free, Team, Organisation)." -ForegroundColor Yellow }
      }
    }

    # 4. Region
    $chosenLocation = $null
    while (-not $chosenLocation) {
      $loc = (Read-Host "Azure region (e.g. westeurope, northeurope, uksouth, swedencentral, eastus2) [westeurope]").Trim().ToLowerInvariant()
      if (-not $loc) { $chosenLocation = "westeurope"; break }
      if ($loc -match '^[a-z0-9]+$') {
        $chosenLocation = $loc
      } else {
        Write-Host "  Use an Azure region name without spaces, such as westeurope or eastus2." -ForegroundColor Yellow
      }
    }

    # 5. Optional custom domain (Team and above)
    $chosenDomain = ""
    if ($chosenTier -ne "free") {
      while ($true) {
        $dom = (Read-Host "Custom domain, optional (e.g. wrapped.contoso.com; Enter to skip)").Trim().ToLowerInvariant()
        if (-not $dom) { break }
        if ($dom -match '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$') {
          $chosenDomain = $dom
          break
        }
        Write-Host "  Enter a host name such as wrapped.contoso.com without https://, or press Enter to skip." -ForegroundColor Yellow
      }
    }

    # 6. Short name (if not already provided)
    if (-not $deployParams.Contains("Name")) {
      while ($true) {
        $n = (Read-Host "Short name for resources and app registration [workwrapped]").Trim().ToLowerInvariant()
        if (-not $n) { $deployParams["Name"] = "workwrapped"; break }
        if ($n -match '^[a-z0-9][a-z0-9-]{1,18}[a-z0-9]$') {
          $deployParams["Name"] = $n
          break
        }
        Write-Host "  Use 3 to 20 lowercase letters, digits and hyphens, starting and ending with a letter or digit." -ForegroundColor Yellow
      }
    }

    $deployParams["Tier"] = $chosenTier
    $deployParams["Location"] = $chosenLocation
    if ($useCopilot) {
      $deployParams["CopilotAddOn"] = $true
      if ($ssoUri) { $deployParams["CopilotSsoApplicationIdUri"] = $ssoUri }
      if ($authConfigId) { $deployParams["CopilotAuthConfigId"] = $authConfigId }
    }
    if ($chosenDomain) { $deployParams["CustomDomain"] = $chosenDomain }
  }

  # Stage the release's deploy.ps1 and Bicep files (or use the local checkout when run from one).
  $stageDir = $null
  $useLocal = $false
  if ($LocalDir -and -not $Bound.ContainsKey("Tag")) {
    $candidateRoot = Split-Path -Parent $LocalDir
    if ((Test-Path (Join-Path $LocalDir "deploy.ps1")) -and (Test-Path (Join-Path $candidateRoot "infra/main.bicep"))) {
      $useLocal = $true
      $deployScript = Join-Path $LocalDir "deploy.ps1"
    }
  }

  try {
    if (-not $useLocal) {
      $stageDir = Join-Path ([System.IO.Path]::GetTempPath()) ("workwrapped-" + [guid]::NewGuid().ToString("n").Substring(0, 8))
      Write-Host ""
      Write-Host "==> Fetching WorkWrapped $ReleaseRef template and script" -ForegroundColor Cyan
      foreach ($rel in Get-ReleaseFiles) {
        $dest = Join-Path $stageDir $rel
        $parent = Split-Path -Parent $dest
        if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
        $url = "https://raw.githubusercontent.com/$Repo/$ReleaseRef/$rel"
        Invoke-WebRequest -Uri $url -OutFile $dest -ErrorAction Stop
      }
      $deployScript = Join-Path $stageDir "deploy/deploy.ps1"
      if (-not $deployParams.Contains("OutDir")) {
        $deployParams["OutDir"] = Join-Path (Get-Location).Path "workwrapped-out"
      }
    }

    $triedLocations = [System.Collections.Generic.List[string]]::new()
    while ($true) {
      $currentLocation = if ($deployParams.Contains("Location")) { [string]$deployParams["Location"] } else { "westeurope" }
      if ($currentLocation -and -not $triedLocations.Contains($currentLocation.ToLowerInvariant())) {
        $triedLocations.Add($currentLocation.ToLowerInvariant())
      }

      try {
        & $deployScript @deployParams
        break
      } catch {
        $msg = $_.Exception.Message
        $currentTier = if ($deployParams.Contains("Tier")) { [string]$deployParams["Tier"] } else { "free" }
        if ($interactive -and -not $WhatIfMode -and $currentTier -eq "free" -and (Test-QuotaError $msg)) {
          Write-Host ""
          Write-Host "    [!]  This subscription has no Free (F1) App Service quota in '$currentLocation'." -ForegroundColor Yellow
          Write-Host "         New subscriptions often start with 0 Free quota in some regions." -ForegroundColor Yellow
          $alternates = @(Get-AlternateLocations -CurrentLocation $currentLocation | Where-Object { -not $triedLocations.Contains($_) })
          $suggested = if ($alternates.Count -gt 0) { $alternates[0] } else { "eastus2" }
          $examples = if ($alternates.Count -gt 0) { ($alternates | Select-Object -First 4) -join ", " } else { "eastus2, westus2" }
          Write-Host ""
          Write-Host "    How would you like to continue?" -ForegroundColor Cyan
          Write-Host "      [1] Try another Azure region on Free (e.g. $examples)"
          Write-Host "      [2] Switch to Team (App Service B1, about €12 / `$13 a month) in '$currentLocation'"
          Write-Host "      [3] Stop here (request Free quota at https://aka.ms/azure-quota, Provider: App Service)"
          $choice = (Read-Host "    Choice [1]").Trim()
          if (-not $choice) { $choice = "1" }
          if ($choice -eq "1") {
            $nextLoc = (Read-Host "    Azure region [$suggested]").Trim().ToLowerInvariant()
            if (-not $nextLoc) { $nextLoc = $suggested }
            if ($nextLoc -notmatch '^[a-z0-9]+$') { throw "Invalid Azure region '$nextLoc'." }
            $deployParams["Location"] = $nextLoc
            continue
          }
          if ($choice -eq "2") {
            $deployParams["Tier"] = "team"
            continue
          }
          Write-Host "    Stopped. Request Free quota at https://aka.ms/azure-quota (Provider: App Service), or run again with another region or Team." -ForegroundColor Cyan
          break
        }
        throw
      }
    }
  } finally {
    if ($stageDir -and (Test-Path $stageDir)) {
      Remove-Item -Recurse -Force $stageDir -ErrorAction SilentlyContinue
    }
  }
} -Bound $boundParams -ReleaseRef $Tag -Repo $Repository -LocalDir $scriptDir -WhatIfMode $isWhatIf
