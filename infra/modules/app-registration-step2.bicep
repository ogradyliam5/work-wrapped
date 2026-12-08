// Second step of the WorkWrapped app registration. Microsoft Graph refuses to pre-authorise a client for a
// scope created in the same request (the 0.x script made two calls for this reason), so main.bicep first
// creates or updates the registration with its access_as_user scope only; this module then declares the
// same registration again (same uniqueName, every property the first step declared, as it declared them)
// and adds what needs that scope, or the registration's app id, to exist: the pre-authorised clients, and
// the registration's own access_as_user scope among its permissions.

extension microsoftGraphV1

@description('The registration\'s uniqueName: the registration the first step created or updated.')
param uniqueName string

@description('Every property the first step declared, as it declared them (displayName, identifierUris, spa, web, api...).')
param registration object

@description('Clients pre-authorised for the registration\'s scopes: Copilot\'s token store with the add-on, otherwise none.')
param preAuthorizedApplications array

@description('The registration\'s application (client) id, from the first step.')
param appId string

@description('Id of the registration\'s access_as_user scope.')
param accessAsUserId string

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
  // The registration's own access_as_user scope is one of its permissions, so the admin consent link
  // (adminconsent?client_id=<app id>) grants it with the rest. The web app asks for it by app id,
  // <app id>/access_as_user, the form Entra requires when an app asks for a token for itself (AADSTS90009).
  requiredResourceAccess: concat(registration.requiredResourceAccess, [
    {
      resourceAppId: appId
      resourceAccess: [
        {
          id: accessAsUserId
          type: 'Scope'
        }
      ]
    }
  ])
}
