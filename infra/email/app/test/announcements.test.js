const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { addedPosts, readPost, waitForPublication } = require('../announce');
const { sendAnnouncement } = require('../src/announcements');
const { announcementEmail } = require('../src/presentation');
const { hash, validAnnouncementToken } = require('../src/security');

const post = readPost('public/posts/new.html', `<!doctype html>
<meta name="description" content="A new &amp; different thought.">
<meta name="email-tagline" content="A tagline I chose &amp; approved.">
<link rel="canonical" href="https://nidiyan.com/posts/new.html">
<h1>new &amp; different</h1>`);

function fixture(testEmail = 'reader@example.com') {
  const rows = new Map();
  const messages = [];
  let version = 0;
  const key = (partition, id) => `${partition}/${id}`;
  const table = {
    async getEntity(partition, id) {
      const entity = rows.get(key(partition, id));
      if (!entity) throw Object.assign(new Error('Missing'), { statusCode: 404 });
      return { ...entity };
    },
    async createEntity(entity) {
      if (rows.has(key(entity.partitionKey, entity.rowKey))) {
        throw Object.assign(new Error('Conflict'), { statusCode: 409 });
      }
      rows.set(key(entity.partitionKey, entity.rowKey), { ...entity, etag: String(++version) });
    },
    async updateEntity(entity, mode, options) {
      const previous = rows.get(key(entity.partitionKey, entity.rowKey));
      assert.equal(mode, 'Merge');
      assert.equal(options.etag, previous.etag);
      rows.set(key(entity.partitionKey, entity.rowKey), { ...previous, ...entity, etag: String(++version) });
    },
    async *listEntities(options) {
      const recipient = testEmail ? testEmail.trim().toLowerCase() : null;
      assert.equal(options.queryOptions.filter, recipient
        ? `PartitionKey eq 'subscriber' and RowKey eq '${hash(recipient)}' and status eq 'active'`
        : "PartitionKey eq 'subscriber' and status eq 'active'");
      for (const entity of [...rows.values()]) {
        if (entity.partitionKey === 'subscriber' && (!recipient || entity.rowKey === hash(recipient))
          && entity.status === 'active') yield { ...entity };
      }
    }
  };
  const sender = {
    async beginSend(message) {
      messages.push(message);
      return { async pollUntilDone() { return { status: 'Succeeded', id: 'operation' }; } };
    }
  };
  async function subscriber(email, status = 'active', confirmedAt = Date.now() - 1000) {
    const entity = {
      partitionKey: 'subscriber', rowKey: hash(email), email, status, confirmedAt,
      unsubscribeHash: hash('ab'.repeat(32))
    };
    await table.createEntity(entity);
    return entity;
  }
  return {
    table, sender, rows, messages, subscriber,
    options: { post, table, sender, senderAddress: 'posts@example.com', publicBaseUrl: 'https://test.azurewebsites.net', testEmail }
  };
}

test('git selection includes all additions in a multi-commit push, not edits, deletes, or renames', t => {
  const directory = mkdtempSync(join(tmpdir(), 'blog-announcements-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = args => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const commit = title => git(['commit', '-qm', `${title}\n\nCo-authored-by: copilot-swe-agent[bot] <198982749+Copilot@users.noreply.github.com>`]);
  git(['init', '-q']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  mkdirSync(join(directory, 'public/posts'), { recursive: true });
  writeFileSync(join(directory, 'public/posts/original.html'), 'original post\n'.repeat(20));
  writeFileSync(join(directory, 'public/posts/edited.html'), 'old');
  writeFileSync(join(directory, 'public/posts/deleted.html'), 'deleted');
  git(['add', '.']);
  commit('Existing posts');
  const before = git(['rev-parse', 'HEAD']).trim();
  writeFileSync(join(directory, 'public/posts/first.html'), post.html.replaceAll('posts/new.html', 'posts/first.html'));
  git(['add', '.']);
  commit('First addition');
  git(['mv', 'public/posts/original.html', 'public/posts/renamed.html']);
  git(['rm', '-q', 'public/posts/deleted.html']);
  writeFileSync(join(directory, 'public/posts/edited.html'), 'edited');
  writeFileSync(join(directory, 'public/posts/second.html'), post.html.replaceAll('posts/new.html', 'posts/second.html'));
  writeFileSync(join(directory, 'public/styles.css'), 'style');
  git(['add', '.']);
  commit('Second addition and unrelated changes');
  const after = git(['rev-parse', 'HEAD']).trim();
  assert.deepEqual(addedPosts(before, after, git), ['public/posts/first.html', 'public/posts/second.html']);
  assert.throws(() => addedPosts('0'.repeat(40), after, git), /InvalidCommitRange/);
  assert.throws(() => addedPosts('--bad', after, git), /InvalidCommitRange/);
  const eventPath = join(directory, 'event.json');
  writeFileSync(eventPath, JSON.stringify({ before, after }));
  const runnerPath = join(directory, 'announce.js');
  writeFileSync(runnerPath, readFileSync(join(__dirname, '../announce.js')));
  const output = execFileSync(process.execPath, [runnerPath], {
    cwd: directory, encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: eventPath }
  });
  assert.match(output, /Dry run: 2 new post\(s\)/);
  assert.match(output, /Would announce: https:\/\/nidiyan.com\/posts\/first.html/);
  assert.match(output, /Would announce: https:\/\/nidiyan.com\/posts\/second.html/);
});

test('post metadata is decoded and invalid paths, canonical URLs, or header injection are rejected', () => {
  assert.equal(post.title, 'new & different');
  assert.equal(post.tagline, 'A tagline I chose & approved.');
  for (const path of ['public/posts/../about.html', 'public/posts/Bad.html', 'public/about.html']) {
    assert.throws(() => readPost(path, post.html), /InvalidPostPath/);
  }
  assert.throws(() => readPost('public/posts/new.html', post.html.replace('nidiyan.com', 'evil.example')), /InvalidPostMetadata/);
  assert.throws(() => readPost('public/posts/new.html', post.html.replace('<h1>new &amp; different</h1>',
    '<h1>hello&#10;Bcc: injected</h1>')), /InvalidPostMetadata/);
});

test('email taglines must be supplied explicitly, not inferred from the page description', () => {
  for (const html of [
    post.html.replace(/<meta name="email-tagline"[^>]+>\n/, ''),
    post.html.replace('A tagline I chose &amp; approved.', '   ')
  ]) {
    assert.throws(() => readPost('public/posts/new.html', html), /MissingEmailTagline/);
  }
  for (const tagline of ['hello&#10;Bcc: injected', 'x'.repeat(1001)]) {
    assert.throws(() => readPost('public/posts/new.html',
      post.html.replace('A tagline I chose &amp; approved.', tagline)), /InvalidPostMetadata/);
  }
});

test('email archive CLI generates recipient-free snapshots using the real send template, without Azure', t => {
  const directory = mkdtempSync(join(tmpdir(), 'blog-email-archive-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  mkdirSync(join(directory, 'public/posts'), { recursive: true });
  writeFileSync(join(directory, 'public/posts/new.html'), post.html);
  const script = join(__dirname, '../archive-announcement.js');
  const options = { cwd: directory, encoding: 'utf8', env: { PATH: process.env.PATH } };
  const output = execFileSync(process.execPath, [script, 'new'], options);
  assert.match(output, /Archived email preview/);
  const content = announcementEmail(post, '{{UNSUBSCRIBE_URL}}');
  const base = join(directory, 'infra/email/archive/new');
  assert.equal(readFileSync(`${base}.html`, 'utf8'), `${content.html}\n`);
  assert.equal(readFileSync(`${base}.txt`, 'utf8'), `Subject: ${content.subject}\n\n${content.plainText}\n`);
  assert.throws(() => execFileSync(process.execPath, [script, '../new'], {
    ...options, stdio: ['ignore', 'pipe', 'pipe']
  }), /InvalidPostSlug/);
  writeFileSync(join(directory, 'public/posts/missing-tagline.html'),
    post.html.replace(/<meta name="email-tagline"[^>]+>\n/, ''));
  assert.throws(() => execFileSync(process.execPath, [script, 'missing-tagline'], {
    ...options, stdio: ['ignore', 'pipe', 'pipe']
  }), /MissingEmailTagline/);
  assert.equal(existsSync(join(directory, 'infra/email/archive/missing-tagline.html')), false);
});

test('publication gate waits for the exact committed page and fails when deployment never appears', async () => {
  let calls = 0;
  let sleeps = 0;
  await waitForPublication(post, {
    async fetchPage(url, options) {
      assert.equal(options.redirect, 'follow');
      assert.ok(url.searchParams.has('announcement-check'));
      calls++;
      return { ok: calls > 1, url: post.url, async text() { return post.html; } };
    },
    async sleep() { sleeps++; }, attempts: 3
  });
  assert.equal(calls, 2);
  assert.equal(sleeps, 1);
  await assert.rejects(waitForPublication(post, {
    async fetchPage() { return { ok: true, url: post.url, async text() { return 'old page'; } }; },
    async sleep() {}, attempts: 2
  }), /PostNotPublished/);
});

test('publication permits same-site pretty URLs but rejects redirects to other pages or hosts', async () => {
  await waitForPublication(post, {
    async fetchPage() {
      return { ok: true, url: 'https://nidiyan.com/posts/new', async text() { return post.html; } };
    }, attempts: 1
  });
  for (const url of ['https://evil.example/posts/new', 'https://nidiyan.com/about.html']) {
    await assert.rejects(waitForPublication(post, {
      async fetchPage() { return { ok: true, url, async text() { return post.html; } }; }, attempts: 1
    }), /UnexpectedPostRedirect/);
  }
});

test('only the active cohort receives individual emails, and reruns do not resend or add new signups', async () => {
  const f = fixture('active@example.com');
  const active = await f.subscriber('active@example.com');
  await f.subscriber('other-active@example.com');
  await f.subscriber('pending@example.com', 'pending');
  await f.subscriber('left@example.com', 'unsubscribed');
  assert.deepEqual(await sendAnnouncement(f.options), { accepted: 1, skipped: 0 });
  assert.equal(f.messages.length, 1);
  assert.deepEqual(f.messages[0].recipients, { to: [{ address: active.email }] });
  assert.ok(f.messages[0].content.plainText.includes(post.tagline));
  const link = new URL(f.messages[0].content.plainText.match(/Stop emails: (\S+)/)[1]);
  assert.equal(link.searchParams.get('id'), active.rowKey);
  assert.equal(validAnnouncementToken(active.unsubscribeHash, active.rowKey, link.searchParams.get('token')), true);
  await f.subscriber('later@example.com', 'active', Date.now() + 1000);
  assert.deepEqual(await sendAnnouncement(f.options), { accepted: 0, skipped: 1 });
  assert.equal(f.messages.length, 1);
});

test('a subscriber leaving after enumeration is skipped by the immediate consent recheck', async t => {
  const f = fixture('');
  const reader = await f.subscriber('reader@example.com');
  const get = f.table.getEntity.bind(f.table);
  t.mock.method(f.table, 'getEntity', async (partition, id) => {
    const entity = await get(partition, id);
    return partition === 'subscriber' ? { ...entity, status: 'unsubscribed' } : entity;
  });
  assert.deepEqual(await sendAnnouncement(f.options), { accepted: 0, skipped: 1 });
  assert.equal(f.messages.length, 0);
  assert.equal(f.rows.get(`post-${hash(post.url)}/${reader.rowKey}`).status, 'skipped');
});

test('an uncertain provider outcome remains claimed and is never automatically resent', async t => {
  const f = fixture();
  await f.subscriber('reader@example.com');
  t.mock.method(f.sender, 'beginSend', async message => {
    f.messages.push(message);
    throw Object.assign(new Error('Timeout'), { code: 'ETIMEDOUT' });
  });
  await assert.rejects(sendAnnouncement(f.options), /Timeout/);
  await assert.rejects(sendAnnouncement(f.options), /CampaignNeedsReconciliation/);
  assert.equal(f.messages.length, 1);
});

test('invalid subscriber addresses or missing unsubscribe state fail before contacting ACS', async () => {
  for (const invalid of [
    { email: null }, { email: 'not-an-email' }, { email: 'other@example.com' },
    { email: 'Reader@Example.com' }, { unsubscribeHash: '' }, { confirmedAt: NaN }
  ]) {
    const f = fixture('');
    const reader = await f.subscriber('reader@example.com');
    Object.assign(f.rows.get(`subscriber/${reader.rowKey}`), invalid);
    await assert.rejects(sendAnnouncement(f.options), /InvalidSubscriberState|InvalidUnsubscribeState/);
    assert.equal(f.messages.length, 0);
  }
});

test('failure to persist provider acceptance also prevents automatic resend', async t => {
  const f = fixture();
  await f.subscriber('reader@example.com');
  t.mock.method(f.table, 'updateEntity', async () => { throw new Error('StorageUnavailable'); });
  await assert.rejects(sendAnnouncement(f.options), /StorageUnavailable/);
  await assert.rejects(sendAnnouncement(f.options), /CampaignNeedsReconciliation/);
  assert.equal(f.messages.length, 1);
});

test('failed provider status or missing operation ID is uncertain and is not retried', async t => {
  for (const result of [{ status: 'Failed', id: 'operation' }, { status: 'Succeeded' }]) {
    const f = fixture();
    await f.subscriber('reader@example.com');
    t.mock.method(f.sender, 'beginSend', async message => {
      f.messages.push(message);
      return { async pollUntilDone() { return result; } };
    });
    await assert.rejects(sendAnnouncement(f.options), /AnnouncementSendUncertain/);
    await assert.rejects(sendAnnouncement(f.options), /CampaignNeedsReconciliation/);
    assert.equal(f.messages.length, 1);
  }
});

test('concurrent campaign attempts cannot send the same delivery twice', async () => {
  const f = fixture();
  await f.subscriber('reader@example.com');
  const results = await Promise.allSettled([sendAnnouncement(f.options), sendAnnouncement(f.options)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(f.messages.length, 1);
});

test('only the configured normalized test address is queried and sent among active subscribers', async () => {
  const f = fixture(' Reader50@Example.com ');
  for (let index = 0; index < 101; index++) await f.subscriber(`reader${index}@example.com`);
  assert.deepEqual(await sendAnnouncement(f.options), { accepted: 1, skipped: 0 });
  assert.deepEqual(f.messages[0].recipients.to, [{ address: 'reader50@example.com' }]);
  assert.deepEqual(await sendAnnouncement(f.options), { accepted: 0, skipped: 1 });
  assert.equal(f.messages.length, 1);
});

test('invalid nonempty test recipient fails before reading or writing subscriber state', async () => {
  for (const testEmail of [' ', null, 123, 'not-an-email', "reader@example.com' or status eq 'active"]) {
    const f = fixture();
    await f.subscriber('reader@example.com');
    await assert.rejects(sendAnnouncement({ ...f.options, testEmail }), /InvalidTestRecipient/);
    assert.equal(f.rows.size, 1);
    assert.equal(f.messages.length, 0);
  }
});

test('an empty or absent test email sends to all eligible subscribers individually and preserves the cutoff on reruns', async () => {
  for (const testEmail of [undefined, '']) {
    const f = fixture('');
    f.options.testEmail = testEmail;
    const readers = [await f.subscriber('first@example.com'), await f.subscriber('second@example.com')];
    await f.subscriber('pending@example.com', 'pending');
    await f.subscriber('left@example.com', 'unsubscribed');
    assert.deepEqual(await sendAnnouncement(f.options), { accepted: 2, skipped: 0 });
    assert.equal(f.messages.length, 2);
    for (const [index, reader] of readers.entries()) {
      assert.deepEqual(f.messages[index].recipients, { to: [{ address: reader.email }] });
      const link = new URL(f.messages[index].content.plainText.match(/Stop emails: (\S+)/)[1]);
      assert.equal(link.searchParams.get('id'), reader.rowKey);
      assert.ok(validAnnouncementToken(reader.unsubscribeHash, reader.rowKey, link.searchParams.get('token')));
    }
    await f.subscriber('later@example.com', 'active', Date.now() + 1000);
    assert.deepEqual(await sendAnnouncement(f.options), { accepted: 0, skipped: 2 });
    assert.equal(f.messages.length, 2);
  }
});

test('expanding a test campaign to all subscribers does not resend to the test recipient', async () => {
  const f = fixture('');
  await f.subscriber('reader@example.com');
  await f.subscriber('other@example.com');
  f.table.listEntities = async function* ({ queryOptions: { filter } }) {
    const recipient = filter.includes('RowKey eq') ? hash('reader@example.com') : null;
    for (const entity of [...f.rows.values()]) {
      if (entity.partitionKey === 'subscriber' && entity.status === 'active'
        && (!recipient || entity.rowKey === recipient)) yield { ...entity };
    }
  };
  assert.deepEqual(await sendAnnouncement({ ...f.options, testEmail: 'reader@example.com' }),
    { accepted: 1, skipped: 0 });
  assert.deepEqual(await sendAnnouncement(f.options), { accepted: 1, skipped: 1 });
  assert.deepEqual(f.messages.map(message => message.recipients.to[0].address),
    ['reader@example.com', 'other@example.com']);
});

test('missing, pending, or unsubscribed test users never fall back to another active user', async () => {
  for (const status of [null, 'pending', 'unsubscribed']) {
    const f = fixture();
    await f.subscriber('other@example.com');
    if (status) await f.subscriber('reader@example.com', status);
    assert.deepEqual(await sendAnnouncement(f.options), { accepted: 0, skipped: 0 });
    assert.equal(f.messages.length, 0);
  }
});
