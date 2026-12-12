const { test } = require('node:test');
const assert = require('node:assert/strict');
const { app } = require('@azure/functions');
const { TableClient } = require('@azure/data-tables');
const { EmailClient } = require('@azure/communication-email');
const { announcementToken } = require('../src/security');

let handler;
const register = app.http;
const registerTimer = app.timer;
app.http = (_name, options) => { handler = options.handler; };
app.timer = () => {};
require('../src/index');
app.http = register;
app.timer = registerTimer;

test('signup confirms on email link GET while unsubscribe and cancellation require POST', async t => {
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
    EMAIL_SENDER: 'posts@example.com'
  });
  let verified = false;
  let hostname = 'unrelated.example';
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, async json() { return { success: verified, hostname }; }
  }));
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
  const row = rows.get(`subscriber/${id}`);
  const originalExpiry = row.expiresAt;
  for (const token of ['invalid', '0'.repeat(64)]) {
    const invalid = new URLSearchParams(confirm.search);
    invalid.set('token', token);
    assert.equal((await handler(request('confirm', 'GET', invalid.toString()), context)).status, 400);
    assert.equal(rows.get(`subscriber/${id}`).status, 'pending');
  }
  row.expiresAt = Date.now() - 1;
  assert.equal((await handler(request('confirm', 'GET', confirm.search), context)).status, 400);
  assert.equal(rows.get(`subscriber/${id}`).status, 'pending');
  row.expiresAt = originalExpiry;
  process.env.SIGNUP_ENABLED = 'false';
  const confirmationPage = await handler(request('confirm', 'GET', confirm.search), context);
  assert.equal(confirmationPage.status, 200);
  assert.match(confirmationPage.body, /<h1>You're on the list\.<\/h1>/);
  assert.doesNotMatch(confirmationPage.body, /<form|<button/);
  assert.equal(confirmationPage.headers['Cache-Control'], 'no-store');
  assert.match(sentMessage.content.html, /href="https:\/\/test\.azurewebsites\.net\/api\/confirm\?id=[a-f0-9]+&amp;token=[a-f0-9]+"/);
  assert.match(sentMessage.content.html, /href="https:\/\/test\.azurewebsites\.net\/api\/unsubscribe\?id=[a-f0-9]+&amp;token=[a-f0-9]+"/);
  assert.equal(rows.get(`subscriber/${id}`).status, 'active');
  assert.equal(rows.get(`subscriber/${id}`).confirmationHash, '');
  assert.equal(typeof rows.get(`subscriber/${id}`).confirmedAt, 'number');
  const announcement = new URLSearchParams({
    id, token: announcementToken(rows.get(`subscriber/${id}`).unsubscribeHash, id)
  });
  assert.equal((await handler(request('confirm', 'GET', announcement.toString()), context)).status, 400);
  const forged = new URLSearchParams({ id, token: '0'.repeat(64) });
  assert.equal((await handler(request('unsubscribe', 'GET', forged.toString()), context)).status, 400);
  assert.equal((await handler(request('confirm', 'GET', confirm.search), context)).status, 400);
  assert.equal((await handler(request('confirm', 'POST', confirm.search), context)).status, 400);
  const unsubscribePage = await handler(request('unsubscribe', 'GET', unsubscribe.search), context);
  assert.equal(unsubscribePage.status, 200);
  assert.match(unsubscribePage.body, /<h1>Want to stop the emails\?<\/h1>/);
  assert.match(unsubscribePage.body, /<form method="post"><button type="submit">Stop emails<\/button><\/form>/);
  assert.equal(rows.get(`subscriber/${id}`).status, 'active');
  assert.equal((await handler(request('unsubscribe', 'GET', announcement.toString()), context)).status, 200);
  assert.equal(rows.get(`subscriber/${id}`).status, 'active');
  const leftPage = await handler(request('unsubscribe', 'POST', announcement.toString()), context);
  assert.equal(leftPage.status, 200);
  assert.match(leftPage.body, /<h1>No more emails\.<\/h1>/);
  assert.match(leftPage.body, /<p>Miss you already :\(<\/p>/);
  assert.equal(rows.get(`subscriber/${id}`).status, 'unsubscribed');
  assert.equal((await handler(request('unsubscribe', 'GET', unsubscribe.search), context)).status, 200);
  process.env.SIGNUP_ENABLED = 'true';
  hostname = 'nidiyan.com';
  rows.delete(`subscriber/${id}`);
  assert.equal((await handler(request('subscribe', 'POST'), context)).status, 200);
  assert.equal(rows.get(`subscriber/${id}`).status, 'pending');
  const cancel = new URL(sentMessage.content.plainText.match(/https:[^\s]+\/api\/unsubscribe[^\s]+/)[0]);
  const cancelPage = await handler(request('unsubscribe', 'GET', cancel.search), context);
  assert.match(cancelPage.body, /cancel your signup request/);
  assert.equal(rows.get(`subscriber/${id}`).status, 'pending');
  assert.equal((await handler(request('unsubscribe', 'POST', cancel.search), context)).status, 200);
  assert.equal(rows.get(`subscriber/${id}`).status, 'unsubscribed');
  const cancelledConfirmation = new URL(sentMessage.content.plainText.match(/https:[^\s]+\/api\/confirm[^\s]+/)[0]);
  assert.equal((await handler(request('confirm', 'GET', cancelledConfirmation.search), context)).status, 400);
  process.env.SIGNUP_ENABLED = 'false';
  assert.equal((await handler(request('subscribe', 'POST'), context)).status, 503);
});
