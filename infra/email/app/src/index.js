const { app } = require('@azure/functions');
const { TableClient } = require('@azure/data-tables');
const { EmailClient } = require('@azure/communication-email');
const { randomBytes } = require('node:crypto');
const { hash, validToken, normalizeEmail } = require('./security');
const { page, confirmationEmail } = require('./presentation');
const generic = () => page('<h1>Check your inbox.</h1><p class="copy">If confirmation is needed, an email will arrive shortly. Check your spam folder too.</p>');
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
    return page('<h1>Nothing here just yet.</h1><p class="copy">This page could not be found. You can head back to the blog below.</p>', 404);
  } catch (error) {
    // Do not log request URLs, email addresses, tokens, or SDK error bodies.
    context.error('Subscription request failed', { code: error.code || error.name, status: error.statusCode });
    return page('<h1>Something went wrong.</h1><p class="copy">Unable to process this request. Please try again later.</p>', 503);
  }
}

async function subscribe(request) {
  if (!process.env.TURNSTILE_SECRET_KEY || process.env.SIGNUP_ENABLED !== 'true') {
    return page('<h1>Letters are on hold.</h1><p class="copy">Email signup isn\'t open yet. There is still plenty to read on the blog.</p>', 503);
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
    content: confirmationEmail(confirm, unsubscribe)
  });
  const sent = await operation.pollUntilDone();
  if (sent.status !== 'Succeeded') throw new Error('ConfirmationSendFailed');
  return generic();
}

async function changeStatus(request, action) {
  const id = request.query.get('id');
  const token = request.query.get('token');
  if (!id || !/^[a-f0-9]{64}$/.test(id)) return page('<h1>This link looks incomplete.</h1><p class="copy">Invalid link. Try opening the full link from your email again.</p>', 400);
  const client = table();
  const entity = await find(client, id);
  const confirming = action === 'confirm';
  if (!entity || !validToken(confirming ? entity.confirmationHash : entity.unsubscribeHash, token)
    || (confirming && (entity.status !== 'pending' || entity.expiresAt < Date.now()))) {
    return page('<h1>This link has had its day.</h1><p class="copy">This link is invalid or expired. To join, <a href="https://nidiyan.com/subscribe.html">request a fresh email</a>. To stop emails, use the link in your latest email.</p>', 400);
  }
  if (request.method === 'GET') {
    return page(confirming
      ? '<h1>Room for one more letter?</h1><p class="copy">One last step, just to be sure it\'s you. Say yes below and I\'ll send new blog posts your way. Free to read, and you can leave any time.</p><form method="post"><button type="submit">Yes, keep me posted</button></form>'
      : '<h1>A little less in your inbox.</h1><p class="copy">No hard feelings. Choose below to stop new-post emails or cancel your signup request. The blog will always be here to read.</p><form method="post"><button type="submit">Stop emails</button></form>');
  }
  await client.updateEntity({
    partitionKey: 'subscriber', rowKey: id,
    status: confirming ? 'active' : 'unsubscribed',
    confirmationHash: '',
    ...(confirming ? { confirmedAt: Date.now() } : { unsubscribedAt: Date.now() })
  }, 'Merge', { etag: entity.etag });
  return page(confirming
    ? '<h1>You\'re on the list.</h1><p class="copy">Your email is confirmed. I\'ll send a note when there\'s a new post to read. Thanks for making room for my words.</p><p><a href="https://nidiyan.com/posts.html">Find something to read</a></p>'
    : '<h1>No more emails.</h1><p class="copy">You\'re off the list, and any pending signup is cancelled. Thanks for spending a little time here.</p><p><a href="https://nidiyan.com/subscribe.html">You\'re welcome back any time</a></p>');
}

app.http('subscriptions', {
  route: '{action}', methods: ['GET', 'POST'], authLevel: 'anonymous', handler
});
