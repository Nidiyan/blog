const { app } = require('@azure/functions');
const { TableClient } = require('@azure/data-tables');
const { EmailClient } = require('@azure/communication-email');
const { randomBytes } = require('node:crypto');
const { hash, validToken, normalizeEmail } = require('./security');
const { page, confirmationEmail } = require('./presentation');
const { recordRequest } = require('./monitoring');
require('./metrics');
const generic = () => page('<p>If confirmation is needed, an email will arrive shortly. Check your spam folder too.</p>');
const table = () => TableClient.fromConnectionString(process.env.AzureWebJobsStorage, 'Subscribers');

async function find(client, id) {
  try {
    return await client.getEntity('subscriber', id);
  } catch (error) {
    if (error.statusCode === 404) return null;
    throw error;
  }
}

async function reserveSend(client) {
  const rowKey = new Date().toISOString().slice(0, 10);
  let counter;
  try {
    counter = await client.getEntity('send-budget', rowKey);
  } catch (error) {
    if (error.statusCode !== 404) throw error;
  }
  if ((counter?.count || 0) >= 50) return false;
  const next = { partitionKey: 'send-budget', rowKey, count: (counter?.count || 0) + 1 };
  try {
    if (counter) await client.updateEntity(next, 'Replace', { etag: counter.etag });
    else await client.createEntity(next);
    return true;
  } catch (error) {
    if (error.statusCode === 409 || error.statusCode === 412) return false;
    throw error;
  }
}

async function handler(request, context) {
  const action = request.params.action;
  if (!['subscribe', 'confirm', 'unsubscribe'].includes(action)) return page('<p>Not found.</p>', 404);
  const started = performance.now();
  const observation = {
    TimeGenerated: new Date().toISOString(), Endpoint: action, Method: request.method,
    Activity: 'none', Outcome: 'completed',
    Synthetic: request.method === 'GET' && request.headers?.get('x-blog-health-probe') === 'true'
  };
  let response;
  try {
    response = action === 'subscribe'
      ? await subscribe(request, observation)
      : await changeStatus(request, action, observation);
  } catch (error) {
    // Do not log request URLs, email addresses, tokens, or SDK error bodies.
    context.error('Subscription request failed', { code: error.code || error.name, status: error.statusCode });
    observation.Outcome = 'error';
    response = page('<p>Unable to process this request. Please try again later.</p>', 503);
  }
  observation.Status = response.status;
  observation.DurationMs = performance.now() - started;
  await recordRequest(observation, context);
  return response;
}

async function subscribe(request, observation) {
  if (!process.env.TURNSTILE_SECRET_KEY || process.env.SIGNUP_ENABLED !== 'true') {
    observation.Outcome = process.env.SIGNUP_ENABLED !== 'true' ? 'paused' : 'misconfigured';
    return page('<p>Subscriptions are not open yet.</p>', 503);
  }
  if (request.method === 'GET') {
    return { status: 303, headers: { Location: 'https://nidiyan.com/subscribe.html', 'Cache-Control': 'no-store' } };
  }
  const form = await request.formData();
  const email = normalizeEmail(form.get('email'));
  if (!email) return page('<p>Enter a valid email address.</p>', 400);
  const challenge = form.get('cf-turnstile-response');
  if (typeof challenge !== 'string' || challenge.length > 2048) return page('<p>Complete the bot check.</p>', 400);
  const verification = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: challenge }),
    signal: AbortSignal.timeout(10000)
  });
  if (!verification.ok) throw new Error('ChallengeServiceUnavailable');
  const result = await verification.json();
  if (!result.success || !['nidiyan.com', 'www.nidiyan.com'].includes(result.hostname)) {
    return page('<p>Bot check failed. Please reload and try again.</p>', 400);
  }
  const client = table();
  const id = hash(email);
  const previous = await find(client, id);
  if (previous?.status === 'active' || (previous && Date.now() - previous.requestedAt < 15 * 60 * 1000)) return generic();
  if (!await reserveSend(client)) return page('<p>Signup is temporarily busy. Please try again tomorrow.</p>', 429);
  const token = randomBytes(32).toString('hex');
  const unsubscribeToken = randomBytes(32).toString('hex');
  const entity = {
    partitionKey: 'subscriber', rowKey: id, email, status: 'pending',
    confirmationHash: hash(token), unsubscribeHash: hash(unsubscribeToken),
    requestedAt: Date.now(), expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    consentVersion: '2026-12-09'
  };
  try {
    if (previous) await client.updateEntity(entity, 'Replace', { etag: previous.etag });
    else await client.createEntity(entity);
  } catch (error) {
    if (error.statusCode === 409 || error.statusCode === 412) return generic();
    throw error;
  }
  observation.Activity = 'signup_pending';
  const base = process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const confirm = `${base}/api/confirm?id=${id}&token=${token}`;
  const unsubscribe = `${base}/api/unsubscribe?id=${id}&token=${unsubscribeToken}`;
  const sender = new EmailClient(process.env.EMAIL_CONNECTION_STRING);
  const operation = await sender.beginSend({
    senderAddress: process.env.EMAIL_SENDER,
    recipients: { to: [{ address: email }] },
    content: confirmationEmail(confirm, unsubscribe)
  });
  const sent = await operation.pollUntilDone();
  if (sent.status !== 'Succeeded') throw new Error('ConfirmationSendFailed');
  return generic();
}

async function changeStatus(request, action, observation) {
  const id = request.query.get('id');
  const token = request.query.get('token');
  if (!id || !/^[a-f0-9]{64}$/.test(id)) return page('<p>Invalid link.</p>', 400);
  const client = table();
  const entity = await find(client, id);
  const confirming = action === 'confirm';
  if (!entity || !validToken(confirming ? entity.confirmationHash : entity.unsubscribeHash, token)
    || (confirming && (entity.status !== 'pending' || entity.expiresAt < Date.now()))) {
    return page('<p>This link is invalid or expired.</p>', 400);
  }
  if (request.method === 'GET') {
    return page(`<h1>${confirming ? "I can't wait for you to read what I write" : 'I already miss you'}</h1><form method="post"><button>${confirming ? 'Confirm subscription' : 'Unsubscribe'}</button></form>`);
  }
  await client.updateEntity({
    partitionKey: 'subscriber', rowKey: id,
    status: confirming ? 'active' : 'unsubscribed',
    confirmationHash: '',
    ...(confirming ? { confirmedAt: Date.now() } : { unsubscribedAt: Date.now() })
  }, 'Merge', { etag: entity.etag });
  if (confirming || entity.status !== 'unsubscribed') {
    observation.Activity = confirming ? 'confirmed' : 'unsubscribed';
  }
  return page(`<p>${confirming ? 'Your subscription is confirmed.' : 'You are unsubscribed.'}</p>`);
}

app.http('subscriptions', {
  route: '{action}', methods: ['GET', 'POST'], authLevel: 'anonymous', handler
});
