// WorkWrapped hosting: the static web app (Azure Static Web Apps) and the MCP server (App Service, Linux).
//
// Recommended: deploy with deploy/deploy.ps1, which also registers the Microsoft Entra apps, uploads the
// code and writes the web app's config.json. This template only creates/updates the Azure resources.
// Compiled to main.json (`az bicep build --file infra/main.bicep`) for the "Deploy to Azure" button.
//
// Nothing here stores user data: the web app is static files and the MCP server is stateless (it reads
// each user's report from that user's own OneDrive with a delegated, on-behalf-of token).

targetScope = 'resourceGroup'

@description('Short name used to derive resource names (lowercase letters, digits and hyphens).')
@minLength(3)
@maxLength(20)
param name string = 'workwrapped'

@description('Region for the App Service plan and MCP server.')
param location string = resourceGroup().location

@description('Region for the Static Web App resource (Free plan regions only; content is served globally).')
@allowed([
  'westeurope'
  'eastus2'
  'centralus'
  'westus2'
  'eastasia'
])
param staticWebAppLocation string = 'westeurope'

@description('App Service plan SKU for the MCP server. F1 is free (60 CPU minutes/day, no always-on); choose B1 for a production rollout.')
@allowed([
  'F1'
  'B1'
  'S1'
  'P0v3'
])
param sku string = 'F1'

@description('Name of the Static Web App.')
param staticWebAppName string = '${name}-web'

@description('Name of the App Service plan.')
param planName string = 'asp-${name}'

@description('Name of the MCP server web app (becomes <name>.azurewebsites.net, so it must be globally unique).')
@maxLength(60)
param mcpAppName string = '${name}-mcp-${take(uniqueString(resourceGroup().id), 6)}'

@description('Optional custom domain the web app is served from (no scheme). Empty = the Static Web App default host.')
param webCustomHost string = ''

@description('Microsoft Entra tenant id of the app registrations.')
param tenantId string = subscription().tenantId

@description('Application (client) id of the "WorkWrapped API" app registration (the MCP server). Empty until registered.')
param apiClientId string = ''

@description('Application (client) id of the "WorkWrapped Web" app registration (allowed to call the MCP server).')
param webClientId string = ''

@description('Application (client) id of the optional "WorkWrapped Copilot Connector" (Copilot Studio).')
param connectorClientId string = ''

@description('Application ID URI from the Teams Developer Portal Entra SSO registration (declarative agent). Optional.')
param copilotSsoApplicationIdUri string = ''

@description('Client secret of "WorkWrapped API", used for the on-behalf-of flow to the user\'s OneDrive. Stored only in App Service settings.')
@secure()
param oboClientSecret string = ''

@description('HMAC key (at least 32 characters) for short-lived export links. Default: random on each deployment.')
@secure()
param linkSecret string = '${newGuid()}${newGuid()}'

@description('Use Files.ReadWrite.AppFolder instead of Files.ReadWrite for the OneDrive ledger (must match the app registration).')
param useAppFolder bool = false

@description('Optional comma-separated CORS allow-list override for the MCP server (default: web app + Microsoft 365 Copilot widget origin).')
param mcpAllowedOrigins string = ''

@description('Optional comma-separated extra Host headers the MCP server accepts (e.g. a custom domain).')
param mcpExtraAllowedHosts string = ''

@description('Tags applied to every resource.')
param tags object = {
  app: 'workwrapped'
}

// Microsoft Enterprise token store: the calling client for Microsoft 365 Copilot Entra SSO.
var copilotTokenStoreClientId = 'ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b'
var hasSso = !empty(copilotSsoApplicationIdUri)
var webHost = empty(webCustomHost) ? staticWebApp.properties.defaultHostname : webCustomHost
var audiences = concat(
  empty(apiClientId) ? [] : ['api://${apiClientId}', apiClientId],
  hasSso ? [copilotSsoApplicationIdUri] : []
)
var allowedClientApps = filter([webClientId, connectorClientId, hasSso ? copilotTokenStoreClientId : ''], id => !empty(id))
var mcpPublicUrl = 'https://${mcpApp.properties.defaultHostName}'

resource staticWebApp 'Microsoft.Web/staticSites@2024-11-01' = {
  name: staticWebAppName
  location: staticWebAppLocation
  tags: tags
  sku: {
    name: 'Free'
    tier: 'Free'
  }
  properties: {
    allowConfigFileUpdates: true
    stagingEnvironmentPolicy: 'Enabled'
  }
}

resource plan 'Microsoft.Web/serverfarms@2024-11-01' = {
  name: planName
  location: location
  tags: tags
  kind: 'linux'
  sku: {
    name: sku
  }
  properties: {
    reserved: true // Linux
  }
}

resource mcpApp 'Microsoft.Web/sites@2024-11-01' = {
  name: mcpAppName
  location: location
  tags: tags
  kind: 'app,linux'
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: false
    publicNetworkAccess: 'Enabled'
    siteConfig: {
      linuxFxVersion: 'NODE|24-lts'
      // The bundle (workwrapped-mcp.zip) is self-contained: src/server.mjs + dist/app/player.html.
      appCommandLine: 'node src/server.mjs'
      alwaysOn: sku != 'F1' // not available on Free
      ftpsState: 'Disabled'
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      http20Enabled: true
      healthCheckPath: '/healthz'
      // Free (F1) Linux plans reject 64-bit workers with a Conflict; Node on Linux ignores the setting otherwise.
      use32BitWorkerProcess: sku == 'F1'
    }
  }
}

// Deployment uses Microsoft Entra auth (az webapp deploy); no FTP or basic-auth publishing credentials.
resource ftpBasicAuth 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-11-01' = {
  parent: mcpApp
  name: 'ftp'
  properties: {
    allow: false
  }
}

resource scmBasicAuth 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-11-01' = {
  parent: mcpApp
  name: 'scm'
  properties: {
    allow: false
  }
}

// Full set of app settings (apps/mcp-server/src/config.ts). Re-deploying replaces them, so every run
// converges to the same configuration. Empty optional values are left out.
resource mcpSettings 'Microsoft.Web/sites/config@2024-11-01' = {
  parent: mcpApp
  name: 'appsettings'
  properties: union(
    {
      WW_AUTH: 'entra'
      WW_HOST: '0.0.0.0'
      WW_PUBLIC_URL: mcpPublicUrl
      WW_WEB_ORIGIN: 'https://${webHost}'
      WW_LINK_SECRET: linkSecret
      WW_STORE: 'onedrive'
      WW_ALLOW_DEMO: 'false'
      WW_ENTRA_TENANT_ID: tenantId
      WW_ENTRA_CLIENT_ID: apiClientId
      WW_ENTRA_AUDIENCES: join(audiences, ',')
      WW_ENTRA_REQUIRED_SCOPE: 'access_as_user'
      WW_ENTRA_ALLOWED_CLIENT_APPS: join(allowedClientApps, ',')
      WW_GRAPH_SCOPES: useAppFolder ? 'https://graph.microsoft.com/Files.ReadWrite.AppFolder' : 'https://graph.microsoft.com/Files.ReadWrite'
      SCM_DO_BUILD_DURING_DEPLOYMENT: 'false'
      WEBSITES_CONTAINER_START_TIME_LIMIT: '600'
    },
    empty(oboClientSecret) ? {} : { WW_ENTRA_CLIENT_SECRET: oboClientSecret },
    empty(mcpAllowedOrigins) ? {} : { WW_ALLOWED_ORIGINS: mcpAllowedOrigins },
    empty(mcpExtraAllowedHosts) ? {} : { WW_ALLOWED_HOSTS: '${mcpApp.properties.defaultHostName},${mcpExtraAllowedHosts},localhost,127.0.0.1' }
  )
}

@description('Default host of the web app (Static Web Apps).')
output webHostName string = staticWebApp.properties.defaultHostname

@description('Host the web app is served from (custom domain if set).')
output webHost string = webHost

@description('Host of the MCP server.')
output mcpHostName string = mcpApp.properties.defaultHostName

@description('MCP endpoint (Streamable HTTP).')
output mcpServerUrl string = '${mcpPublicUrl}/mcp'

output staticWebAppName string = staticWebApp.name
output mcpAppName string = mcpApp.name
output planName string = plan.name
