const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TableClient } = require('@azure/data-tables');
const { ManagedIdentityCredential } = require('@azure/identity');
const { spawnSync } = require('node:child_process');
const { snapshot, handler } = require('../src/metrics');

test('the daily timer is registered only with explicit opt-in and never runs on startup', () => {
  for (const enabled of ['', 'false', 'true']) {
    const result = spawnSync(process.execPath, ['-e', `
      const { app } = require('@azure/functions');
      const timers = [];
      app.timer = (name, options) => timers.push({ name, ...options });
      require('./src/metrics');
      console.log(JSON.stringify(timers));
    `], {
      cwd: require('node:path').resolve(__dirname, '..'),
      env: { ...process.env, EMAIL_MONITORING_ENABLED: enabled }, encoding: 'utf8'
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), enabled === 'true' ? [{
      name: 'subscriberMetrics', schedule: '0 0 0 * * *', runOnStartup: false, useMonitor: true
    }] : []);
  }
});

test('snapshot selects only subscriber status, counts all pages, and excludes private fields', async () => {
  const client = {
    async *listEntities(options) {
      assert.deepEqual(options.queryOptions, {
        filter: "PartitionKey eq 'subscriber'", select: ['status']
      });
      yield { status: 'active', email: 'private@example.com', confirmationHash: 'secret' };
      yield { status: 'pending' };
      yield { status: 'active' };
      yield { status: 'unsubscribed' };
      yield { status: 'unexpected-private-value' };
      yield {};
    }
  };
  const result = await snapshot(client, new Date('2026-12-09T18:00:00Z'));
  assert.deepEqual(result, {
    TimeGenerated: '2026-12-09T18:00:00.000Z',
    Active: 2, Pending: 1, Unsubscribed: 1, Other: 2, Total: 6
  });
});

test('an empty subscriber partition produces a real zero snapshot', async () => {
  const counts = await snapshot({ async *listEntities() {} });
  assert.equal(counts.Total, 0);
  assert.equal(counts.Active, 0);
});

function configure(t) {
  t.mock.property(process, 'env', {
    ...process.env,
    EMAIL_MONITORING_STORAGE_ACCOUNT: 'testemailstore',
    EMAIL_MONITORING_RULE_ID: `dcr-${'a'.repeat(32)}`,
    EMAIL_MONITORING_ENDPOINT: 'https://test.eastus-1.ingest.monitor.azure.com/'
  });
  t.mock.method(ManagedIdentityCredential.prototype, 'getToken', async scope => {
    assert.equal(scope, 'https://monitor.azure.com/.default');
    return { token: 'test-token', expiresOnTimestamp: Date.now() + 3600000 };
  });
}

test('collector authenticates with managed identity and publishes only the aggregate', async t => {
  configure(t);
  t.mock.method(TableClient.prototype, 'listEntities', async function* () {
    assert.equal(this.url, 'https://testemailstore.table.core.windows.net');
    yield { status: 'active', email: 'private@example.com' };
  });
  let published = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    published = true;
    assert.equal(url.origin, 'https://test.eastus-1.ingest.monitor.azure.com');
    assert.equal(url.pathname, `/dataCollectionRules/dcr-${'a'.repeat(32)}/streams/Custom-SubscriberMetrics`);
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    const [counts] = JSON.parse(options.body);
    assert.deepEqual(Object.keys(counts).sort(), ['Active', 'Other', 'Pending', 'TimeGenerated', 'Total', 'Unsubscribed']);
    assert.equal(counts.Active, 1);
    return { ok: true };
  });
  await handler({}, { error() { assert.fail('Unexpected error'); } });
  assert.equal(published, true);
});

test('partial scans, ingestion failures, and invalid endpoints fail without publishing false counts or private errors', async t => {
  configure(t);
  const logged = [];
  const context = { error(message) { logged.push(message); } };
  let sends = 0;
  const list = t.mock.method(TableClient.prototype, 'listEntities', async function* () {
    yield { status: 'active' };
    throw new Error('private@example.com?token=secret');
  });
  t.mock.method(globalThis, 'fetch', async () => { sends++; return { ok: false }; });
  await assert.rejects(handler({}, context), /^Error: SubscriberMetricsCollectionFailed$/);
  assert.equal(sends, 0);
  list.mock.mockImplementation(async function* () { yield { status: 'pending' }; });
  await assert.rejects(handler({}, context), /SubscriberMetricsCollectionFailed/);
  assert.equal(sends, 1);
  for (const endpoint of ['https://attacker.example/', 'http://test.ingest.monitor.azure.com/']) {
    process.env.EMAIL_MONITORING_ENDPOINT = endpoint;
    await assert.rejects(handler({}, context), /SubscriberMetricsCollectionFailed/);
  }
  assert.equal(sends, 1);
  assert.equal(logged.length, 4);
  assert.doesNotMatch(JSON.stringify(logged), /private@example|token=|secret/);
});
