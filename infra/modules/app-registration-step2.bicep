// Second step of the WorkWrapped app registration. Microsoft Graph refuses to pre-authorise a client for a
// scope created in the same request (the 0.x script made two calls for this reason), so main.bicep first
// creates or updates the registration with its access_as_user scope only; this module then declares the
// same registration again (same uniqueName, every property the first step declared, as it declared them)
// and adds what needs that scope to exist: the pre-authorised clients.

extension microsoftGraphV1

@description('The registration\'s uniqueName: the registration the first step created or updated.')
param uniqueName string

@description('Every property the first step declared, as it declared them (displayName, identifierUris, spa, web, api...).')
param registration object

@description('Clients pre-authorised for the registration\'s scopes: Copilot\'s token store with the add-on, otherwise none.')
param preAuthorizedApplications array

resource app 'Microsoft.Graph/applications@v1.0' = {
  uniqueName: uniqueName
  displayName: registration.displayName
  signInAudience: registration.signInAudience
  isFallbackPublicClient: registration.isFallbackPublicClient
  identifierUris: registration.identifierUris
  info: registration.info
  spa: registration.spa
  web: registration.web
  api: union(registration.api, {
    preAuthorizedApplications: preAuthorizedApplications
  })
  requiredResourceAccess: registration.requiredResourceAccess
}
