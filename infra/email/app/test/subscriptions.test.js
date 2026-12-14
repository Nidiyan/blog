const { test } = require('node:test');
const assert = require('node:assert/strict');
const { app } = require('@azure/functions');
const { TableClient } = require('@azure/data-tables');
const { EmailClient } = require('@azure/communication-email');
const { ManagedIdentityCredential } = require('@azure/identity');

let handler;
const register = app.http;
app.http = (_name, options) => { handler = options.handler; };
require('../src/index');
app.http = register;

test('signup requires bot verification, explicit confirmation, and supports cancellation', async t => {
  const rows = new Map();
  const key = entity => `${entity.partitionKey}/${entity.rowKey}`;
  const missing = () => Object.assign(new Error('Missing'), { statusCode: 404 });
  let version = 0;
  const client = {
    async getEntity(partition, id) {
      const entity = rows.get(`${partition}/${id}`);
      if (!entity) throw missing();
      return { ...entity };
    },
    async createEntity(entity) {
      rows.set(key(entity), { ...entity, etag: String(++version) });
    },
    async updateEntity(entity, mode, options) {
      const previous = rows.get(key(entity));
      assert.equal(options.etag, previous.etag);
      rows.set(key(entity), { ...(mode === 'Merge' ? previous : {}), ...entity, etag: String(++version) });
    }
  };
  t.mock.method(TableClient, 'fromConnectionString', () => client);
  let sentMessage;
  t.mock.method(EmailClient.prototype, 'beginSend', async message => {
    sentMessage = message;
    return { async pollUntilDone() { return { status: 'Succeeded' }; } };
  });
  t.mock.property(process, 'env', {
    ...process.env,
    SIGNUP_ENABLED: 'true', TURNSTILE_SECRET_KEY: 'test-secret',
    PUBLIC_BASE_URL: 'https://test.azurewebsites.net',
    EMAIL_CONNECTION_STRING: 'endpoint=https://test.communication.azure.com/;accesskey=dGVzdA==',
    EMAIL_SENDER: 'posts@example.com',
    EMAIL_MONITORING_ENABLED: 'true',
    EMAIL_MONITORING_ENDPOINT: 'https://test.ingest.monitor.azure.com/',
    EMAIL_MONITORING_RULE_ID: `dcr-${'a'.repeat(32)}`
  });
  t.mock.method(ManagedIdentityCredential.prototype, 'getToken', async () => ({ token: 'monitoring-test-token' }));
  const telemetry = [];
  let verified = false;
  let hostname = 'unrelated.example';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (new URL(url).hostname.endsWith('.ingest.monitor.azure.com')) {
      telemetry.push(...JSON.parse(options.body));
      return { ok: true };
    }
    return { ok: true, async json() { return { success: verified, hostname }; } };
  });
  const request = (action, method, query = '') => ({
    params: { action }, method, query: new URLSearchParams(query),
    async formData() { return new URLSearchParams({ email: 'Reader@Example.com', 'cf-turnstile-response': 'challenge' }); }
  });
  const context = { error(...args) { assert.fail(`Unexpected error: ${JSON.stringify(args)}`); } };
  assert.equal((await handler(request('subscribe', 'POST'), context)).status, 400);
  assert.equal(rows.size, 0);
  verified = true;
  assert.equal((await handler(request('subscribe', 'POST'), context)).status, 400);
  assert.equal(rows.size, 0);
  hostname = 'www.nidiyan.com';
  assert.equal((await handler(request('subscribe', 'POST'), context)).status, 200);
  assert.equal(sentMessage.recipients.to[0].address, 'reader@example.com');
  const confirm = new URL(sentMessage.content.plainText.match(/https:[^\s]+\/api\/confirm[^\s]+/)[0]);
  const unsubscribe = new URL(sentMessage.content.plainText.match(/https:[^\s]+\/api\/unsubscribe[^\s]+/)[0]);
  const id = confirm.searchParams.get('id');
  assert.equal(rows.get(`subscriber/${id}`).status, 'pending');
  assert.notEqual(rows.get(`subscriber/${id}`).confirmationHash, confirm.searchParams.get('token'));
  const confirmationPage = await handler(request('confirm', 'GET', confirm.search), context);
  assert.equal(confirmationPage.status, 200);
  assert.ok(confirmationPage.body.includes("<h1>I can't wait for you to read what I write</h1>"));
  assert.match(confirmationPage.body, /<form method="post"><button>Confirm subscription<\/button><\/form>/);
  assert.equal(confirmationPage.headers['Cache-Control'], 'no-store');
  assert.match(sentMessage.content.html, /href="https:\/\/test\.azurewebsites\.net\/api\/confirm\?id=[a-f0-9]+&amp;token=[a-f0-9]+"/);
  assert.match(sentMessage.content.html, /href="https:\/\/test\.azurewebsites\.net\/api\/unsubscribe\?id=[a-f0-9]+&amp;token=[a-f0-9]+"/);
  assert.equal(rows.get(`subscriber/${id}`).status, 'pending');
  assert.equal((await handler(request('confirm', 'POST', confirm.search), context)).status, 200);
  assert.equal(telemetry.at(-1).Activity, 'confirmed');
  assert.equal(rows.get(`subscriber/${id}`).status, 'active');
  assert.equal((await handler(request('confirm', 'POST', confirm.search), context)).status, 400);
  const unsubscribePage = await handler(request('unsubscribe', 'GET', unsubscribe.search), context);
  assert.equal(unsubscribePage.status, 200);
  assert.match(unsubscribePage.body, /<h1>I already miss you<\/h1>/);
  assert.match(unsubscribePage.body, /<form method="post"><button>Unsubscribe<\/button><\/form>/);
  assert.equal(rows.get(`subscriber/${id}`).status, 'active');
  assert.equal((await handler(request('unsubscribe', 'POST', unsubscribe.search), context)).status, 200);
  assert.equal(rows.get(`subscriber/${id}`).status, 'unsubscribed');
  assert.equal((await handler(request('unsubscribe', 'POST', unsubscribe.search), context)).status, 200);
  assert.equal(telemetry.at(-1).Activity, 'none');
  hostname = 'nidiyan.com';
  rows.delete(`subscriber/${id}`);
  assert.equal((await handler(request('subscribe', 'POST'), context)).status, 200);
  assert.equal(rows.get(`subscriber/${id}`).status, 'pending');
  process.env.SIGNUP_ENABLED = 'false';
  assert.equal((await handler(request('subscribe', 'POST'), context)).status, 503);
  assert.equal(telemetry.at(-1).Outcome, 'paused');
  process.env.SIGNUP_ENABLED = 'true';
  delete process.env.TURNSTILE_SECRET_KEY;
  assert.equal((await handler(request('subscribe', 'POST'), context)).status, 503);
  assert.equal(telemetry.at(-1).Outcome, 'misconfigured');
  assert.deepEqual(telemetry.filter(event => event.Activity !== 'none').map(event => event.Activity),
    ['signup_pending', 'confirmed', 'unsubscribed', 'signup_pending']);
  for (const event of telemetry) {
    assert.deepEqual(Object.keys(event).sort(),
      ['Activity', 'DurationMs', 'Endpoint', 'Method', 'Outcome', 'Status', 'Synthetic', 'TimeGenerated']);
    assert.ok(event.DurationMs >= 0);
  }
  assert.doesNotMatch(JSON.stringify(telemetry), /reader@example|test-secret|token=|confirmationHash|unsubscribeHash/);
});
