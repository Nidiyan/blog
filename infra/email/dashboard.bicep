@description('Existing email resource prefix, matching setup.sh NAME.')
@minLength(3)
@maxLength(16)
param name string

@description('Region supporting Log Analytics and direct data collection rules.')
param location string

@description('System-assigned principal ID of the existing Function App.')
param collectorPrincipalId string

@description('Probe locations; enabled probes are billed per location and execution.')
@minLength(1)
param probeLocations array = ['us-va-ash-azr']

var columns = [
  { name: 'TimeGenerated', type: 'datetime' }
  { name: 'Active', type: 'long' }
  { name: 'Pending', type: 'long' }
  { name: 'Unsubscribed', type: 'long' }
  { name: 'Other', type: 'long' }
  { name: 'Total', type: 'long' }
]

var operationColumns = [
  { name: 'TimeGenerated', type: 'datetime' }
  { name: 'Endpoint', type: 'string' }
  { name: 'Method', type: 'string' }
  { name: 'Activity', type: 'string' }
  { name: 'Outcome', type: 'string' }
  { name: 'Synthetic', type: 'boolean' }
  { name: 'Status', type: 'long' }
  { name: 'DurationMs', type: 'real' }
]

resource functionApp 'Microsoft.Web/sites@2023-12-01' existing = {
  name: '${name}-subscriptions'
}

resource subscribers 'Microsoft.Storage/storageAccounts/tableServices/tables@2023-05-01' existing = {
  name: '${name}store/default/Subscribers'
}

resource workspace 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${name}-metrics'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    features: {
      enableLogAccessUsingOnlyResourcePermissions: false
    }
  }
}

resource metricsTable 'Microsoft.OperationalInsights/workspaces/tables@2022-10-01' = {
  parent: workspace
  name: 'SubscriberMetrics_CL'
  properties: {
    plan: 'Analytics'
    retentionInDays: 30
    totalRetentionInDays: 30
    schema: {
      name: 'SubscriberMetrics_CL'
      columns: columns
    }
  }
}

resource operationsTable 'Microsoft.OperationalInsights/workspaces/tables@2022-10-01' = {
  parent: workspace
  name: 'EmailOperations_CL'
  properties: {
    plan: 'Analytics'
    retentionInDays: 30
    totalRetentionInDays: 30
    schema: { name: 'EmailOperations_CL', columns: operationColumns }
  }
}

resource rule 'Microsoft.Insights/dataCollectionRules@2023-03-11' = {
  name: '${name}-subscriber-metrics'
  location: location
  kind: 'Direct'
  properties: {
    streamDeclarations: {
      'Custom-SubscriberMetrics': {
        columns: columns
      }
      'Custom-EmailOperations': {
        columns: operationColumns
      }
    }
    destinations: {
      logAnalytics: [
        {
          name: 'subscriberMetrics'
          workspaceResourceId: workspace.id
        }
      ]
    }
    dataFlows: [
      {
        streams: ['Custom-SubscriberMetrics']
        destinations: ['subscriberMetrics']
        transformKql: 'source'
        outputStream: 'Custom-SubscriberMetrics_CL'
      }
      {
        streams: ['Custom-EmailOperations']
        destinations: ['subscriberMetrics']
        transformKql: 'source'
        outputStream: 'Custom-EmailOperations_CL'
      }
    ]
  }
  dependsOn: [metricsTable, operationsTable]
}

resource tableReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(subscribers.id, collectorPrincipalId, 'subscriber-metrics-reader')
  scope: subscribers
  properties: {
    principalId: collectorPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '76199698-9eea-4c19-bc75-cec21354c6b6')
  }
}

resource metricsPublisher 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(rule.id, collectorPrincipalId, 'subscriber-metrics-publisher')
  scope: rule
  properties: {
    principalId: collectorPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '3913510d-42f4-4e42-8a64-420c390055eb')
  }
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: '${name}-availability'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: workspace.id
    IngestionMode: 'LogAnalytics'
  }
}

var endpoints = ['subscribe', 'confirm', 'unsubscribe']

resource probes 'Microsoft.Insights/webtests@2022-06-15' = [for endpoint in endpoints: {
  name: '${name}-${endpoint}-availability'
  location: location
  kind: 'standard'
  tags: { 'hidden-link:${insights.id}': 'Resource' }
  properties: {
    SyntheticMonitorId: '${name}-${endpoint}-availability'
    Name: '${name}-${endpoint}-availability'
    Kind: 'standard'
    Enabled: false
    Frequency: 900
    Timeout: 30
    RetryEnabled: true
    Locations: [for probeLocation in probeLocations: { Id: probeLocation }]
    Request: {
      RequestUrl: 'https://${functionApp.properties.defaultHostName}/api/${endpoint}'
      HttpVerb: 'GET'
      FollowRedirects: false
      ParseDependentRequests: false
      Headers: [{ key: 'X-Blog-Health-Probe', value: 'true' }]
    }
    ValidationRules: {
      ExpectedHttpStatusCode: endpoint == 'subscribe' ? 503 : 400
      IgnoreHttpStatusCode: false
      SSLCheck: true
      SSLCertRemainingLifetimeCheck: 7
      ContentValidation: {
        ContentMatch: endpoint == 'subscribe' ? 'Subscriptions are not open yet.' : 'Invalid link.'
        IgnoreCase: false
        PassIfTextFound: true
      }
    }
  }
}]

var workbookData = replace(replace(replace(replace(
  string(loadJsonContent('./dashboard.workbook.json')),
  '__WORKSPACE_ID__', workspace.id),
  '__RESOURCE_GROUP_ID__', resourceGroup().id),
  '__FUNCTION_ID__', functionApp.id),
  '__ACS_ID__', resourceId('Microsoft.Communication/communicationServices', '${name}-acs'))

resource dashboard 'Microsoft.Insights/workbooks@2022-04-01' = {
  name: guid(resourceGroup().id, name, 'email-operations')
  location: location
  kind: 'shared'
  properties: {
    displayName: 'Blog email operations'
    serializedData: workbookData
    sourceId: resourceGroup().id
    category: 'workbook'
  }
}

output ingestionEndpoint string = rule.properties.endpoints.logsIngestion
output immutableRuleId string = rule.properties.immutableId
output dashboardId string = dashboard.id
output workspaceId string = workspace.id
