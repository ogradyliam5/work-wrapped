// Writes the web app's settings without wiping the ones the template doesn't own (for example a value
// an admin added later): the template's settings are merged into the settings already there.

@description('Name of the existing web app.')
param siteName string

// Secure: the values can include a secret an admin set (for example WW_LINK_SECRET, or a 0.x
// WW_ENTRA_CLIENT_SECRET), and a plain parameter is stored in the deployment, readable with Reader.
@secure()
@description('The settings the app has now (list() of its appsettings config).')
param currentAppSettings object

@description('Settings the template owns: always written, even when empty (an empty value turns a feature off).')
param appSettings object

@description('Settings written only when they have a value; otherwise whatever is there stays.')
param appSettingsIfSet object = {}

resource site 'Microsoft.Web/sites@2024-11-01' existing = {
  name: siteName
}

var setOnly = toObject(filter(items(appSettingsIfSet), item => !empty(item.value)), item => item.key, item => item.value)

resource settings 'Microsoft.Web/sites/config@2024-11-01' = {
  parent: site
  name: 'appsettings'
  properties: union(currentAppSettings, appSettings, setOnly)
}
