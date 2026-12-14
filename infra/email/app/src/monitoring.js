const { ManagedIdentityCredential } = require('@azure/identity');

let credential;

async function publish(stream, record, timeoutMs = 5000) {
  const rule = process.env.EMAIL_MONITORING_RULE_ID;
  const endpoint = new URL(process.env.EMAIL_MONITORING_ENDPOINT);
  if (!['Custom-SubscriberMetrics', 'Custom-EmailOperations'].includes(stream)
    || !/^dcr-[a-f0-9]{32}$/.test(rule || '')
    || endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.ingest.monitor.azure.com')
    || endpoint.username || endpoint.password || endpoint.port || endpoint.pathname !== '/'
    || endpoint.search || endpoint.hash) {
    throw new Error('InvalidMonitoringConfiguration');
  }
  const signal = AbortSignal.timeout(timeoutMs);
  credential ||= new ManagedIdentityCredential();
  const token = await credential.getToken('https://monitor.azure.com/.default', { abortSignal: signal });
  if (!token?.token) throw new Error('MissingMonitoringCredential');
  const response = await fetch(new URL(
    `/dataCollectionRules/${rule}/streams/${stream}?api-version=2023-01-01`, endpoint
  ), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([record]),
    signal
  });
  if (!response.ok) throw new Error('MonitoringIngestionFailed');
}

async function recordRequest(record, context) {
  if (process.env.EMAIL_MONITORING_ENABLED !== 'true') return;
  try {
    await publish('Custom-EmailOperations', record);
  } catch {
    // Monitoring failure must not undo an already committed subscriber change or trigger a resend.
    context.error('Email request telemetry failed; dashboard activity may be incomplete.');
  }
}

module.exports = { publish, recordRequest };
