const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ManagedIdentityCredential } = require('@azure/identity');
const { recordRequest } = require('../src/monitoring');

test('request monitoring is opt-in and ingestion failures are explicitly logged without changing business results', async t => {
  t.mock.property(process, 'env', {
    ...process.env, EMAIL_MONITORING_ENABLED: 'false',
    EMAIL_MONITORING_ENDPOINT: 'https://test.ingest.monitor.azure.com/',
    EMAIL_MONITORING_RULE_ID: `dcr-${'a'.repeat(32)}`
  });
  t.mock.method(ManagedIdentityCredential.prototype, 'getToken', async () => ({ token: 'test-token' }));
  let sends = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    sends++;
    throw new Error('private@example.com?token=secret');
  });
  const errors = [];
  const context = { error(message) { errors.push(message); } };
  await recordRequest({ Endpoint: 'subscribe' }, context);
  assert.equal(sends, 0);
  process.env.EMAIL_MONITORING_ENABLED = 'true';
  await recordRequest({ Endpoint: 'subscribe' }, context);
  assert.equal(sends, 1);
  assert.deepEqual(errors, ['Email request telemetry failed; dashboard activity may be incomplete.']);
});
