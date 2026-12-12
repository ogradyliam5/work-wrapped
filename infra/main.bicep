// WorkWrapped for one organisation: one App Service that serves the web app, /config.json,
// /teams-app.zip and the optional Copilot add-on (the MCP server), its managed identity and the
// Microsoft Entra app registration. deploy/install.ps1 and deploy/deploy.ps1 deploy this template
// from Azure Cloud Shell or the Azure CLI. Compiled to main.json (`pnpm infra:build`).
//
// Nothing here holds a secret or user data:
//   - the server signs in to Microsoft Entra with its managed identity (a federated credential), not a secret;
//   - the export-link key is created by the server on its own storage (/home/data), never by the template;
//   - the server keeps no user content; on Organisation, Table storage holds build progress only.
//
// Deploying again is safe: Azure resources keep their names, the app registration is found by its
// uniqueName (no duplicates), and app settings are merged, so a setting the template doesn't own stays.
// Moving to a bigger tier changes the plan's size, Always On, autoscale and storage; nothing else.
// The template never grants admin consent: its adminConsentUrl output is for an administrator to open.
//
// multiTenant is for the hosted service (the work-wrapped-hosted repository): one deployment that any
// organisation's admin adds with addToOrganisationUrl. Its server only serves the page: no Copilot add-on,
// no server builds, no MCP endpoints and no on-behalf-of credential.

extension microsoftGraphV1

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

@description('Release package the app runs from (WEBSITE_RUN_FROM_PACKAGE). Each release\'s main.json points at its own package.')
param packageUrl string = 'https://github.com/ogradyliam5/work-wrapped/releases/download/v1.0.3/workwrapped-app.zip'

@description('Optional custom domain (no scheme), e.g. wrapped.contoso.com. Team and above only (ignored on Free). Its CNAME and asuid TXT records must exist first.')
param customDomain string = ''

@description('Copilot add-on, after the single sign-on step: the Application ID URI the Teams Developer Portal gave. Leave empty on the first deployment.')
param copilotSsoApplicationIdUri string = ''

@description('Copilot add-on, after the single sign-on step: the Microsoft Entra SSO registration id (auth config id). Leave empty on the first deployment.')
param copilotAuthConfigId string = ''

@description('The hosted service (work-wrapped-hosted) only: one deployment any organisation can add. Work accounts from any organisation sign in; the Copilot add-on and server builds are off. Leave false to run WorkWrapped for your own organisation.')
param multiTenant bool = false

@description('The hosted service only: who runs it, named on its landing, privacy and terms pages.')
param operatorName string = ''

@description('The hosted service only: where people reach whoever runs it (an https address).')
param operatorContactUrl string = ''

// ------------------------------------------------------------------------------------------ names

var tags = {
  app: 'workwrapped'
}

// The hosted service never runs the Copilot add-on or server builds: they would mean its server handling
// other organisations' data. Its server only serves the page.
var addOn = copilotAddOn && !multiTenant
var copilotSsoUri = multiTenant ? '' : copilotSsoApplicationIdUri
var copilotAuthConfig = multiTenant ? '' : copilotAuthConfigId

// Prices (North Europe, 730 h/month): free EUR 0, team ~EUR 12, organisation ~EUR 56-170 plus a few cents of storage.
// maxJobs: Copilot add-on builds at once on one instance (heavy years need memory; F1 has 1 GB and 60 CPU minutes a day).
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
// Organisation: builds at once across all instances (autoscale reaches 3).
var maxJobsTotal = 6

var suffix = uniqueString(resourceGroup().id, name)
var siteName = '${name}-${take(suffix, 6)}'
var appUniqueName = 'workwrapped-${suffix}'
var appDisplayName = name == 'workwrapped' ? 'WorkWrapped' : 'WorkWrapped (${name})'
var jobTableName = 'workwrappedjobs'

// Deterministic, so the scope keeps its id on every deployment (and nothing has to read it back first).
var accessAsUserId = guid(resourceGroup().id, appUniqueName, 'access_as_user')
// Application ID URI: tenant id plus the registration's uniqueName (an app can't name its own appId here).
var apiIdentifierUri = 'api://${tenant().tenantId}/${appUniqueName}'

var hasCustomDomain = !empty(customDomain) && tier != 'free'
var graphAppId = '00000003-0000-0000-c000-000000000000'
// Microsoft Enterprise token store: the client Microsoft 365 Copilot uses for Entra single sign-on.
var copilotTokenStoreClientId = 'ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b'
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
      // The release package (workwrapped-app.zip): src/server.mjs, web/, teams-app/, dist/app/player.html.
      appCommandLine: 'node src/server.mjs'
      alwaysOn: tiers[tier].alwaysOn // not available on Free
      ftpsState: 'Disabled'
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      http20Enabled: true
      healthCheckPath: '/healthz'
      // Free (F1) Linux plans reject 64-bit workers with a Conflict; Node on Linux ignores the setting otherwise.
      use32BitWorkerProcess: tier == 'free'
    }
  }
}

// The app runs from a package URL: no FTP or basic-auth publishing credentials.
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

// Custom domain (Team and above): bind the host name, issue the free managed certificate, then bind it.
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
    // The server uses its managed identity; no account keys.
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

// ------------------------------------------------------------ Microsoft Entra app registration
//
// One registration for the web app and the API (Part 3's consent rule): the web app signs people in
// and asks for Graph consent with it, and the server's on-behalf-of exchange uses the same client, so
// the consent given in #/connect (or by an admin) is the one the server needs. Single tenant, except for
// the hosted service (multiTenant), where any organisation's admin adds it with addToOrganisationUrl.

resource graphSp 'Microsoft.Graph/servicePrincipals@v1.0' existing = {
  appId: graphAppId
}

// The registration's properties, declared once and written in two steps. Microsoft Graph refuses to
// pre-authorise a client for a scope created in the same request (the 0.x script made two calls for this
// reason), so the first step (app, below) creates or updates the registration with its access_as_user
// scope only, and the second (appRegistrationStep2) declares the same registration again, with these same
// properties, adding the pre-authorisation of Copilot's token store and, since it needs the registration's
// client id, its own access_as_user scope among its permissions (so admin consent covers it).
var appSignInAudience = multiTenant ? 'AzureADMultipleOrgs' : 'AzureADMyOrg'
var appIsFallbackPublicClient = false
var appIdentifierUris = concat([apiIdentifierUri], empty(copilotSsoUri) ? [] : [copilotSsoUri])
var appInfo = {
  privacyStatementUrl: '${appUrl}/privacy.html'
  termsOfServiceUrl: '${appUrl}/terms.html'
}
// redirect.html runs MSAL's redirect bridge; brk-multihub://<host> is Nested App Authentication in Teams and Outlook.
var appSpa = {
  redirectUris: concat(map(webHosts, host => 'https://${host}/redirect.html'), map(webHosts, host => 'brk-multihub://${host}'))
}
// Copilot single sign-on sends its consent prompt back here. The hosted service's admin consent comes back
// to /added (a redirect URI can't hold a #fragment; the server forwards it to the web app's #/added).
var addedRedirectUri = '${appUrl}/added'
var appWeb = {
  redirectUris: addOn
    ? ['https://teams.microsoft.com/api/platform/v1.0/oAuthConsentRedirect']
    : multiTenant ? [addedRedirectUri] : []
  implicitGrantSettings: {
    enableAccessTokenIssuance: false
    enableIdTokenIssuance: false
  }
}
var appApi = {
  requestedAccessTokenVersion: 2
  oauth2PermissionScopes: [
    {
      id: accessAsUserId
      value: 'access_as_user'
      type: 'User'
      isEnabled: true
      adminConsentDisplayName: 'Use WorkWrapped as the signed-in user'
      adminConsentDescription: 'Lets WorkWrapped build and show the signed-in person\'s own private work story, on their behalf.'
      userConsentDisplayName: 'Use WorkWrapped as you'
      userConsentDescription: 'Lets WorkWrapped build and show your own private work story, on your behalf.'
    }
  ]
}
// Delegated Microsoft Graph permissions: packages/graph/src/scopes.ts, plus sign-in and offline_access
// (a server build renews its token for as long as it runs). Listed here; nothing is consented here.
var appRequiredResourceAccess = [
  {
    resourceAppId: graphAppId
    resourceAccess: [
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'openid')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'profile')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'offline_access')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'User.Read')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'MailboxSettings.Read')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'Mail.ReadBasic')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'Mail.Read')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'Calendars.ReadBasic')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'Calendars.Read')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'Chat.Read')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'ChannelMessage.Read.All')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'Files.Read.All')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'Files.ReadWrite')[0].id, type: 'Scope' }
      { id: filter(graphSp.oauth2PermissionScopes, s => s.value == 'Tasks.Read')[0].id, type: 'Scope' }
    ]
  }
]
// The same delegated permissions as the web app asks for them (MSAL adds openid, profile and offline_access to
// every sign-in): what the hosted service's add-to-your-organisation link asks an admin to approve.
var graphConsentScopes = [
  'openid'
  'profile'
  'offline_access'
  'https://graph.microsoft.com/User.Read'
  'https://graph.microsoft.com/MailboxSettings.Read'
  'https://graph.microsoft.com/Mail.ReadBasic'
  'https://graph.microsoft.com/Mail.Read'
  'https://graph.microsoft.com/Calendars.ReadBasic'
  'https://graph.microsoft.com/Calendars.Read'
  'https://graph.microsoft.com/Chat.Read'
  'https://graph.microsoft.com/ChannelMessage.Read.All'
  'https://graph.microsoft.com/Files.Read.All'
  'https://graph.microsoft.com/Files.ReadWrite'
  'https://graph.microsoft.com/Tasks.Read'
]

// Step 1: the registration with its scope.
resource app 'Microsoft.Graph/applications@v1.0' = {
  uniqueName: appUniqueName
  displayName: appDisplayName
  signInAudience: appSignInAudience
  isFallbackPublicClient: appIsFallbackPublicClient
  identifierUris: appIdentifierUris
  info: appInfo
  spa: appSpa
  web: appWeb
  api: appApi
  requiredResourceAccess: appRequiredResourceAccess

  // The managed identity signs the server in for on-behalf-of: no client secret anywhere. The hosted
  // service gets no credential at all: its server never acts for anyone, in any organisation.
  resource managedIdentityCredential 'federatedIdentityCredentials@v1.0' = if (!multiTenant) {
    name: '${app.uniqueName}/workwrapped-managed-identity'
    description: 'WorkWrapped server on-behalf-of exchange, signed in with its user-assigned managed identity'
    issuer: '${environment().authentication.loginEndpoint}${tenant().tenantId}/v2.0'
    subject: identity.properties.principalId
    audiences: [
      'api://AzureADTokenExchange'
    ]
  }
}

resource appServicePrincipal 'Microsoft.Graph/servicePrincipals@v1.0' = {
  appId: app.appId
}

// Step 2: the same registration, now that its scope and client id exist, with Copilot's token store
// pre-authorised for the scope and the scope listed among the registration's own permissions.
// After the other Graph writes, so nothing else writes the registration at the same time.
module appRegistrationStep2 'modules/app-registration-step2.bicep' = {
  name: 'workwrapped-app-registration-step2'
  params: {
    uniqueName: appUniqueName
    registration: {
      displayName: appDisplayName
      signInAudience: appSignInAudience
      isFallbackPublicClient: appIsFallbackPublicClient
      identifierUris: appIdentifierUris
      info: appInfo
      spa: appSpa
      web: appWeb
      api: appApi
      requiredResourceAccess: appRequiredResourceAccess
    }
    preAuthorizedApplications: addOn
      ? [
          {
            appId: copilotTokenStoreClientId
            delegatedPermissionIds: [accessAsUserId]
          }
        ]
      : []
    appId: app.appId
    accessAsUserId: accessAsUserId
  }
  dependsOn: [
    app::managedIdentityCredential
    appServicePrincipal
  ]
}

// The hosted service: an admin of any organisation approves WorkWrapped's delegated permissions for their
// organisation (Microsoft's own admin consent page) and comes back to the web app's #/added.
var addToOrganisationUrl = multiTenant
  ? '${environment().authentication.loginEndpoint}organizations/v2.0/adminconsent?client_id=${app.appId}&scope=${uriComponent(join(graphConsentScopes, ' '))}&redirect_uri=${uriComponent(addedRedirectUri)}'
  : ''

// ------------------------------------------------------------------------------- App settings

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
      // The hosted service signs in work accounts from any organisation.
      WW_ENTRA_TENANT_ID: multiTenant ? 'organizations' : tenant().tenantId
      WW_ENTRA_CLIENT_ID: app.appId
      WW_WEB_CLIENT_ID: app.appId
      WW_ENTRA_AUDIENCES: join(concat([apiIdentifierUri, app.appId], empty(copilotSsoUri) ? [] : [copilotSsoUri]), ',')
      WW_ENTRA_REQUIRED_SCOPE: 'access_as_user'
      WW_ENTRA_ALLOWED_CLIENT_APPS: join(concat([app.appId], addOn ? [copilotTokenStoreClientId] : []), ',')
      WW_GRAPH_SCOPES: 'https://graph.microsoft.com/Files.ReadWrite'
      // The on-behalf-of credential; the hosted service has none.
      WW_MANAGED_IDENTITY_CLIENT_ID: multiTenant ? '' : identity.properties.clientId
      // Server builds (the Copilot add-on) only when the add-on was chosen, and never on the hosted service.
      WW_SERVER_BUILDS: addOn ? 'on' : 'off'
      WW_COPILOT_ADDON: addOn ? 'on' : 'off'
      // The hosted service: no MCP endpoints, the operator named on its pages, and its add-to-your-organisation link.
      WW_HOSTED: multiTenant ? 'on' : 'off'
      WW_OPERATOR_NAME: operatorName
      WW_OPERATOR_CONTACT_URL: operatorContactUrl
      WW_ADD_TO_ORGANISATION_URL: addToOrganisationUrl
      WW_MAX_CONCURRENT_JOBS: string(tiers[tier].maxJobs)
      // Empty below Organisation, so moving down a tier turns them off.
      WW_JOB_TABLE_URL: tier == 'organisation' ? '${storage!.properties.primaryEndpoints.table}${jobTableName}' : ''
      WW_MAX_CONCURRENT_JOBS_TOTAL: tier == 'organisation' ? string(maxJobsTotal) : ''
    }
    // Set by the Copilot single sign-on step; a redeploy without it keeps the value already there.
    appSettingsIfSet: {
      WW_MCP_AUTH_CONFIG_ID: copilotAuthConfig
    }
  }
  dependsOn: [
    appServicePrincipal
    app::managedIdentityCredential
    jobTable
    tableRole
  ]
}

// ------------------------------------------------------------------------------------ outputs

@description('The WorkWrapped address to share with people.')
output appUrl string = appUrl

@description('For an administrator to review and grant the permissions for the whole organisation. The template never grants consent.')
output adminConsentUrl string = '${environment().authentication.loginEndpoint}${tenant().tenantId}/adminconsent?client_id=${app.appId}'

@description('The hosted service only: the link an admin of any organisation opens to add WorkWrapped to it (Microsoft\'s admin consent page). Empty otherwise.')
output addToOrganisationUrl string = addToOrganisationUrl

@description('The Teams / Microsoft 365 app package, built from this deployment, to upload in the Teams admin center.')
output teamsAppPackageUrl string = '${appUrl}/teams-app.zip'

@description('Copilot add-on: where to do the one remaining single sign-on step (Tools > Microsoft Entra SSO client ID registration). Empty when there is nothing left to do.')
output copilotNextStep string = addOn && empty(copilotAuthConfig) ? 'https://dev.teams.microsoft.com/tools' : ''

@description('Copilot add-on: the values to enter in that single sign-on registration.')
output copilotSsoRegistration object = addOn
  ? {
      baseUrl: '${appUrl}/mcp'
      clientId: app.appId
      scope: '${apiIdentifierUri}/access_as_user'
    }
  : {}

@description('Application (client) id of the WorkWrapped app registration.')
output clientId string = app.appId

@description('Name of the App Service app (for logs and restarts).')
output siteName string = site.name

@description('For a custom domain: the value of its asuid TXT record.')
output customDomainVerificationId string = site.properties.customDomainVerificationId
