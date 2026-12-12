// Azure portal ("Deploy to Azure" button) template for WorkWrapped.
//
// Deploys only Azure Resource Manager resources (App Service plan, Linux web app running the release
// package, user-assigned managed identity, optional custom domain + TLS, and on Organisation: Table
// storage, role assignment and autoscale). It deliberately declares no Microsoft Graph Bicep extension
// resources, because the Azure portal refuses Microsoft Graph extension calls with
// Authorization_RequestDenied even for Global Administrators.
//
// After this deployment succeeds, paste its `nextStepCommand` output into Azure Cloud Shell (the `>_`
// button in the Azure portal): that runs `deploy/install.ps1` -> `deploy/deploy.ps1` -> `infra/main.bicep`
// with the exact same resource names and carried-over parameters, creating the WorkWrapped Entra app
// registration, wiring its client id into App Service settings, and printing `adminConsentUrl`.
//
// Redeploying from the portal (e.g. changing tier) merges app settings and preserves the Entra client id
// and audiences already configured on the site.
//
// Compiled to infra/portal.json (`pnpm infra:build`).

targetScope = 'resourceGroup'

@description('Short name for the resources (lowercase letters, digits and hyphens).')
@minLength(3)
@maxLength(20)
param name string = 'workwrapped'

@description('Region for every resource.')
param location string = resourceGroup().location

@description('Size: free (App Service F1, no cost), team (B1, always on) or organisation (P0v3, autoscale 1-3, Table storage for Copilot build progress).')
@allowed([
  'free'
  'team'
  'organisation'
])
param tier string = 'free'

@description('Turn on the Copilot add-on (WorkWrapped in Microsoft 365 Copilot chat). It needs one more single sign-on step afterwards.')
param copilotAddOn bool = false

@description('Release package the app runs from (WEBSITE_RUN_FROM_PACKAGE). Each release\'s portal.json points at its own package.')
param packageUrl string = 'https://github.com/ogradyliam5/work-wrapped/releases/download/v1.1.0/workwrapped-app.zip'

@description('Optional custom domain (no scheme), e.g. wrapped.contoso.com. Team and above only (ignored on Free). Its CNAME and asuid TXT records must exist first.')
param customDomain string = ''

@description('Copilot add-on, after the single sign-on step: the Application ID URI the Teams Developer Portal gave. Leave empty on the first deployment.')
param copilotSsoApplicationIdUri string = ''

@description('Copilot add-on, after the single sign-on step: the Microsoft Entra SSO registration id (auth config id). Leave empty on the first deployment.')
param copilotAuthConfigId string = ''

// ------------------------------------------------------------------------------------------ names

var tags = {
  app: 'workwrapped'
}

// Pinned by `pnpm release:prepare`: matches the release tag this portal.json belongs to.
var installScriptUrl = 'https://raw.githubusercontent.com/ogradyliam5/work-wrapped/v1.1.0/deploy/install.ps1'

var tiers = {
  free: {
    sku: 'F1'
    alwaysOn: false
    maxJobs: 1
  }
  team: {
    sku: 'B1'
    alwaysOn: true
    maxJobs: 3
  }
  organisation: {
    sku: 'P0v3'
    alwaysOn: true
    maxJobs: 3
  }
}
var maxJobsTotal = 6

var suffix = uniqueString(resourceGroup().id, name)
var siteName = '${name}-${take(suffix, 6)}'
var jobTableName = 'workwrappedjobs'
var hasCustomDomain = !empty(customDomain) && tier != 'free'
var tableDataContributor = '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3'

// -------------------------------------------------------------------------------- App Service

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${name}'
  location: location
  tags: tags
  // Wait for the App Service plan so a quota failure on Free (SubscriptionIsOverQuotaForSku) doesn't
  // leave the identity stranded in that region when the admin retries in another region.
  dependsOn: [
    plan
  ]
}

resource plan 'Microsoft.Web/serverfarms@2024-11-01' = {
  name: 'asp-${name}'
  location: location
  tags: tags
  kind: 'linux'
  sku: {
    name: tiers[tier].sku
  }
  properties: {
    reserved: true // Linux
  }
}

resource site 'Microsoft.Web/sites@2024-11-01' = {
  name: siteName
  location: location
  tags: tags
  kind: 'app,linux'
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: false
    publicNetworkAccess: 'Enabled'
    siteConfig: {
      linuxFxVersion: 'NODE|24-lts'
      appCommandLine: 'node src/server.mjs'
      alwaysOn: tiers[tier].alwaysOn
      ftpsState: 'Disabled'
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      http20Enabled: true
      healthCheckPath: '/healthz'
      use32BitWorkerProcess: tier == 'free'
    }
  }
}

resource ftpBasicAuth 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-11-01' = {
  parent: site
  name: 'ftp'
  properties: {
    allow: false
  }
}

resource scmBasicAuth 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-11-01' = {
  parent: site
  name: 'scm'
  properties: {
    allow: false
  }
}

resource domainBinding 'Microsoft.Web/sites/hostNameBindings@2024-11-01' = if (!empty(customDomain) && tier != 'free') {
  parent: site
  name: empty(customDomain) ? 'unused.invalid' : customDomain
  properties: {
    siteName: site.name
    hostNameType: 'Verified'
    customHostNameDnsRecordType: 'CName'
    sslState: 'Disabled'
  }
}

resource domainCertificate 'Microsoft.Web/certificates@2024-11-01' = if (!empty(customDomain) && tier != 'free') {
  name: '${siteName}-${empty(customDomain) ? 'unused' : replace(customDomain, '.', '-')}'
  location: location
  tags: tags
  properties: {
    serverFarmId: plan.id
    canonicalName: customDomain
  }
  dependsOn: [
    domainBinding
  ]
}

module domainTls 'modules/sni-binding.bicep' = if (!empty(customDomain) && tier != 'free') {
  name: 'workwrapped-domain-tls'
  params: {
    siteName: site.name
    hostName: customDomain
    thumbprint: domainCertificate!.properties.thumbprint
  }
}

var webHosts = concat([site.properties.defaultHostName], hasCustomDomain ? [customDomain] : [])
var primaryHost = hasCustomDomain ? customDomain : site.properties.defaultHostName
var appUrl = 'https://${primaryHost}'

// ------------------------------------------------------- Organisation: Table storage and autoscale

resource storage 'Microsoft.Storage/storageAccounts@2024-01-01' = if (tier == 'organisation') {
  name: 'st${take(suffix, 13)}'
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: {
    name: 'Standard_LRS'
  }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    defaultToOAuthAuthentication: true
    supportsHttpsTrafficOnly: true
    publicNetworkAccess: 'Enabled'
  }
}

resource tableService 'Microsoft.Storage/storageAccounts/tableServices@2024-01-01' = if (tier == 'organisation') {
  parent: storage
  name: 'default'
}

resource jobTable 'Microsoft.Storage/storageAccounts/tableServices/tables@2024-01-01' = if (tier == 'organisation') {
  parent: tableService
  name: jobTableName
}

resource tableRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (tier == 'organisation') {
  name: guid(resourceGroup().id, storage.id, identity.id, tableDataContributor)
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', tableDataContributor)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource autoscale 'Microsoft.Insights/autoscalesettings@2022-10-01' = if (tier == 'organisation') {
  name: 'autoscale-${name}'
  location: location
  tags: tags
  properties: {
    enabled: true
    targetResourceUri: plan.id
    profiles: [
      {
        name: 'cpu'
        capacity: {
          minimum: '1'
          maximum: '3'
          default: '1'
        }
        rules: [
          {
            metricTrigger: {
              metricName: 'CpuPercentage'
              metricResourceUri: plan.id
              timeGrain: 'PT1M'
              statistic: 'Average'
              timeWindow: 'PT10M'
              timeAggregation: 'Average'
              operator: 'GreaterThan'
              threshold: 70
            }
            scaleAction: {
              direction: 'Increase'
              type: 'ChangeCount'
              value: '1'
              cooldown: 'PT10M'
            }
          }
          {
            metricTrigger: {
              metricName: 'CpuPercentage'
              metricResourceUri: plan.id
              timeGrain: 'PT1M'
              statistic: 'Average'
              timeWindow: 'PT10M'
              timeAggregation: 'Average'
              operator: 'LessThan'
              threshold: 30
            }
            scaleAction: {
              direction: 'Decrease'
              type: 'ChangeCount'
              value: '1'
              cooldown: 'PT10M'
            }
          }
        ]
      }
    ]
  }
}

// ------------------------------------------------------------------------------- App settings

// Entra client id and audiences are written by the Cloud Shell registration step (infra/main.bicep)
// and kept here because modules/app-settings.bicep merges into the existing settings.
module appSettings 'modules/app-settings.bicep' = {
  name: 'workwrapped-app-settings'
  params: {
    siteName: site.name
    currentAppSettings: list('${site.id}/config/appsettings', '2024-11-01').properties
    appSettings: {
      WEBSITE_RUN_FROM_PACKAGE: packageUrl
      SCM_DO_BUILD_DURING_DEPLOYMENT: 'false'
      WEBSITES_CONTAINER_START_TIME_LIMIT: '600'
      WW_AUTH: 'entra'
      WW_HOST: '0.0.0.0'
      WW_PUBLIC_URL: appUrl
      WW_WEB_ORIGIN: appUrl
      WW_ALLOWED_HOSTS: join(concat(webHosts, ['localhost', '127.0.0.1']), ',')
      WW_STORE: 'onedrive'
      WW_ALLOW_DEMO: 'false'
      WW_ENTRA_TENANT_ID: tenant().tenantId
      WW_ENTRA_REQUIRED_SCOPE: 'access_as_user'
      WW_GRAPH_SCOPES: 'https://graph.microsoft.com/Files.ReadWrite'
      WW_MANAGED_IDENTITY_CLIENT_ID: identity.properties.clientId
      WW_SERVER_BUILDS: copilotAddOn ? 'on' : 'off'
      WW_COPILOT_ADDON: copilotAddOn ? 'on' : 'off'
      WW_HOSTED: 'off'
      WW_MAX_CONCURRENT_JOBS: string(tiers[tier].maxJobs)
      WW_JOB_TABLE_URL: tier == 'organisation' ? '${storage!.properties.primaryEndpoints.table}${jobTableName}' : ''
      WW_MAX_CONCURRENT_JOBS_TOTAL: tier == 'organisation' ? string(maxJobsTotal) : ''
    }
    appSettingsIfSet: {
      WW_MCP_AUTH_CONFIG_ID: copilotAddOn ? copilotAuthConfigId : ''
    }
  }
  dependsOn: [
    jobTable
    tableRole
  ]
}

// Reference copilotSsoApplicationIdUri so Bicep carries it in deployment parameters for nextStepCommand
// (deploy.ps1 reads properties.parameters from this deployment) without unused-parameter warnings.
var hasCopilotSsoUri = !empty(copilotSsoApplicationIdUri)

// ------------------------------------------------------------------------------------ outputs

@description('Paste this line into Azure Cloud Shell (the >_ button in the Azure portal) to create the Microsoft Entra app registration and print adminConsentUrl.')
output nextStepCommand string = '& ([scriptblock]::Create((irm ${installScriptUrl}))) -ResourceGroup ${resourceGroup().name} -Name ${name} -SubscriptionId ${subscription().subscriptionId} -Yes'

@description('The WorkWrapped address to share with people (available once nextStepCommand finishes).')
output appUrl string = appUrl

@description('The Teams / Microsoft 365 app package, available once nextStepCommand finishes.')
output teamsAppPackageUrl string = '${appUrl}/teams-app.zip'

@description('App Service site name.')
output siteName string = site.name

@description('Resource group name.')
output resourceGroupName string = resourceGroup().name

@description('Managed identity client id.')
output managedIdentityClientId string = identity.properties.clientId

@description('Custom domain verification id (value for the asuid TXT record).')
output customDomainVerificationId string = site.properties.customDomainVerificationId

@description('Whether a Copilot SSO Application ID URI was supplied in this deployment.')
output copilotSsoConfigured bool = copilotAddOn && hasCopilotSsoUri
