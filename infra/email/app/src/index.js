const { app } = require('@azure/functions');
const { TableClient } = require('@azure/data-tables');
const { EmailClient } = require('@azure/communication-email');
const { randomBytes } = require('node:crypto');
const { hash, validToken, normalizeEmail } = require('./security');

const page = (body, status = 200) => ({
  status,
  headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  },
  body: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Blog subscriptions</title><body><main>${body}<p><a href="https://nidiyan.com">Back to the blog</a></p></main></body></html>`
});
const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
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
  try {
    const action = request.params.action;
    if (action === 'subscribe') return await subscribe(request);
    if (action === 'confirm' || action === 'unsubscribe') return await changeStatus(request, action);
    return page('<p>Not found.</p>', 404);
  } catch (error) {
    // Do not log request URLs, email addresses, tokens, or SDK error bodies.
    context.error('Subscription request failed', { code: error.code || error.name, status: error.statusCode });
    return page('<p>Unable to process this request. Please try again later.</p>', 503);
  }
}

async function subscribe(request) {
  if (!process.env.TURNSTILE_SECRET_KEY || process.env.SIGNUP_ENABLED !== 'true') {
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
  const base = process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const confirm = `${base}/api/confirm?id=${id}&token=${token}`;
  const unsubscribe = `${base}/api/unsubscribe?id=${id}&token=${unsubscribeToken}`;
  const sender = new EmailClient(process.env.EMAIL_CONNECTION_STRING);
  const operation = await sender.beginSend({
    senderAddress: process.env.EMAIL_SENDER,
    recipients: { to: [{ address: email }] },
    content: {
      subject: 'Confirm your blog subscription',
      plainText: `Confirm your subscription to new posts at nidiyan.com:\n${confirm}\n\nThis link expires in 24 hours. If you did not request this, ignore this email.\nCancel this request: ${unsubscribe}`,
      html: `<p>Confirm your subscription to new posts at nidiyan.com:</p><p><a href="${escape(confirm)}">Confirm subscription</a></p><p>This link expires in 24 hours. If you did not request this, ignore this email.</p><p><a href="${escape(unsubscribe)}">Cancel this request</a></p>`
    }
  });
  const sent = await operation.pollUntilDone();
  if (sent.status !== 'Succeeded') throw new Error('ConfirmationSendFailed');
  return generic();
}

async function changeStatus(request, action) {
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
    return page(`<h1>${confirming ? 'Confirm subscription' : 'Unsubscribe'}</h1><form method="post"><button>${confirming ? 'Confirm subscription' : 'Unsubscribe'}</button></form>`);
  }
  await client.updateEntity({
    partitionKey: 'subscriber', rowKey: id,
    status: confirming ? 'active' : 'unsubscribed',
    confirmationHash: '',
    ...(confirming ? { confirmedAt: Date.now() } : { unsubscribedAt: Date.now() })
  }, 'Merge', { etag: entity.etag });
  return page(`<p>${confirming ? 'Your subscription is confirmed.' : 'You are unsubscribed.'}</p>`);
}

app.http('subscriptions', {
  route: '{action}', methods: ['GET', 'POST'], authLevel: 'anonymous', handler
});
