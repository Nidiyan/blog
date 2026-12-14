const { app } = require('@azure/functions');
const { TableClient } = require('@azure/data-tables');
const { ManagedIdentityCredential } = require('@azure/identity');
const { publish } = require('./monitoring');

async function snapshot(client, now = new Date()) {
  const counts = { TimeGenerated: now.toISOString(), Active: 0, Pending: 0, Unsubscribed: 0, Other: 0, Total: 0 };
  const states = new Map([['active', 'Active'], ['pending', 'Pending'], ['unsubscribed', 'Unsubscribed']]);
  const entities = client.listEntities({
    queryOptions: { filter: "PartitionKey eq 'subscriber'", select: ['status'] },
    abortSignal: AbortSignal.timeout(120000)
  });
  for await (const entity of entities) {
    counts[states.get(entity.status) || 'Other']++;
    counts.Total++;
  }
  return counts;
}

async function handler(_timer, context) {
  try {
    const account = process.env.EMAIL_MONITORING_STORAGE_ACCOUNT;
    if (!/^[a-z0-9]{3,24}$/.test(account || '')) {
      throw new Error('InvalidMetricsConfiguration');
    }
    const credential = new ManagedIdentityCredential();
    const client = new TableClient(`https://${account}.table.core.windows.net`, 'Subscribers', credential);
    const counts = await snapshot(client);
    await publish('Custom-SubscriberMetrics', counts, 30000);
  } catch {
    // SDK error bodies can include private service data; never pass them to host logging.
    context.error('Subscriber metrics collection failed; the latest snapshot may be stale.');
    throw new Error('SubscriberMetricsCollectionFailed');
  }
}

if (process.env.EMAIL_MONITORING_ENABLED === 'true') {
  app.timer('subscriberMetrics', {
    schedule: '0 0 0 * * *', runOnStartup: false, useMonitor: true, handler
  });
}

module.exports = { snapshot, handler };
