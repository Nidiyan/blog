const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TableClient } = require('@azure/data-tables');
const { pollPosts, pollerHandler, sitemapPosts } = require('../src/post-poller');
const { hash, validAnnouncementToken } = require('../src/security');

const oldUrl = 'https://nidiyan.com/posts/old.html';
const newUrl = 'https://nidiyan.com/posts/new.html';
const sitemap = urls => `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>https://nidiyan.com/about.html</loc></url>
${urls.map(url => `<url><loc>${url}</loc></url>`).join('\n')}</urlset>`;
const html = url => `<link rel="canonical" href="${url}">
<meta name="description" content="A new thought."><h1>new thought</h1>`;

function fixture() {
  let urls = [oldUrl];
  let version = 0;
  const messages = [];
  const rows = new Map();
  const table = {
    async getEntity(partition, id) {
      const entity = rows.get(`${partition}/${id}`);
      if (!entity) throw Object.assign(new Error('Missing'), { statusCode: 404 });
      return { ...entity };
    },
    async createEntity(entity) {
      const key = `${entity.partitionKey}/${entity.rowKey}`;
      if (rows.has(key)) throw Object.assign(new Error('Conflict'), { statusCode: 409 });
      rows.set(key, { ...entity, etag: String(++version) });
    },
    async updateEntity(entity, mode, options) {
      const key = `${entity.partitionKey}/${entity.rowKey}`;
      const previous = rows.get(key);
      assert.equal(mode, 'Merge');
      assert.equal(options.etag, previous.etag);
      rows.set(key, { ...previous, ...entity, etag: String(++version) });
    },
    async *listEntities() {
      for (const entity of rows.values()) {
        if (entity.partitionKey === 'subscriber' && entity.status === 'active') yield { ...entity };
      }
    }
  };
  for (const status of ['active', 'pending', 'unsubscribed']) {
    const email = `${status}@example.com`;
    const rowKey = hash(email);
    rows.set(`subscriber/${rowKey}`, {
      partitionKey: 'subscriber', rowKey, email, status, confirmedAt: Date.now() - 1000,
      unsubscribeHash: hash('ab'.repeat(32)), etag: String(++version)
    });
  }
  const sender = {
    async beginSend(message) {
      messages.push(message);
      return { async pollUntilDone() { return { status: 'Succeeded', id: 'operation' }; } };
    }
  };
  const options = {
    table, sender, senderAddress: 'posts@example.com', publicBaseUrl: 'https://test.azurewebsites.net',
    async fetchPage(url, request) {
      assert.equal(request.redirect, 'error');
      return {
        ok: true, async text() { return url.endsWith('sitemap.xml') ? sitemap(urls) : html(url); }
      };
    }
  };
  return { rows, table, sender, messages, options, setUrls(next) { urls = next; } };
}

test('the first poll baselines the archive; later new posts send only once to active readers', async () => {
  const f = fixture();
  assert.deepEqual(await pollPosts(f.options), { baselined: 1, announced: 0 });
  assert.equal(f.messages.length, 0);
  f.setUrls([oldUrl, newUrl]);
  assert.deepEqual(await pollPosts(f.options), { baselined: 0, announced: 1 });
  assert.equal(f.messages.length, 1);
  assert.deepEqual(f.messages[0].recipients, { to: [{ address: 'active@example.com' }] });
  assert.ok(f.messages[0].content.plainText.includes(newUrl));
  const link = new URL(f.messages[0].content.plainText.match(/Stop emails: (\S+)/)[1]);
  const reader = f.rows.get(`subscriber/${hash('active@example.com')}`);
  assert.equal(validAnnouncementToken(reader.unsubscribeHash, reader.rowKey, link.searchParams.get('token')), true);
  assert.deepEqual(await pollPosts(f.options), { baselined: 0, announced: 0 });
  f.setUrls([oldUrl]);
  await pollPosts(f.options);
  f.setUrls([oldUrl, newUrl]);
  await pollPosts(f.options);
  assert.equal(f.messages.length, 1);
});

test('a failed cursor update does not duplicate an accepted email on the next poll', async t => {
  const f = fixture();
  await pollPosts(f.options);
  f.setUrls([oldUrl, newUrl]);
  const update = f.table.updateEntity.bind(f.table);
  let failed = false;
  t.mock.method(f.table, 'updateEntity', async (entity, mode, options) => {
    if (entity.partitionKey === 'post-poller' && !failed) {
      failed = true;
      throw new Error('CursorWriteFailed');
    }
    return update(entity, mode, options);
  });
  await assert.rejects(pollPosts(f.options), /CursorWriteFailed/);
  assert.equal(f.messages.length, 1);
  await pollPosts(f.options);
  assert.equal(f.messages.length, 1);
});

test('uncertain provider outcomes keep the cursor unchanged and require reconciliation', async t => {
  const f = fixture();
  await pollPosts(f.options);
  f.setUrls([oldUrl, newUrl]);
  t.mock.method(f.sender, 'beginSend', async message => {
    f.messages.push(message);
    throw new Error('Timeout');
  });
  await assert.rejects(pollPosts(f.options), /Timeout/);
  assert.deepEqual(JSON.parse(f.rows.get('post-poller/cursor').urls), [oldUrl]);
  await assert.rejects(pollPosts(f.options), /CampaignNeedsReconciliation/);
  assert.equal(f.messages.length, 1);
});

test('bad sitemap, failed live pages, and corrupt cursor do not proceed to sending', async () => {
  for (const xml of ['', '<urlset>', sitemap([]), sitemap([newUrl + '?bad=1'])]) {
    assert.throws(() => sitemapPosts(xml), /InvalidPostSitemap/);
  }
  const f = fixture();
  await pollPosts(f.options);
  f.setUrls([oldUrl, newUrl]);
  await assert.rejects(pollPosts({
    ...f.options,
    async fetchPage(url) {
      return { ok: url.endsWith('sitemap.xml'), async text() { return sitemap([oldUrl, newUrl]); } };
    }
  }), /PublishedSiteFetchFailed/);
  const cursor = f.rows.get('post-poller/cursor');
  cursor.urls = JSON.stringify(['https://evil.example/posts/new.html']);
  await assert.rejects(pollPosts(f.options), /InvalidPollerCursor/);
  assert.equal(f.messages.length, 0);
});

test('the registered handler defaults to disabled and never opens Azure clients', async t => {
  t.mock.property(process, 'env', {});
  t.mock.method(TableClient, 'fromConnectionString', () => assert.fail('Unexpected Azure access'));
  const logs = [];
  await pollerHandler({}, { log(...args) { logs.push(args); }, error() { assert.fail('Unexpected error'); } });
  assert.deepEqual(logs, [['Post polling disabled']]);
  process.env.POST_POLLER_ENABLED = 'true';
  const errors = [];
  await assert.rejects(pollerHandler({}, {
    log() { assert.fail('Unexpected success'); }, error(...args) { errors.push(args); }
  }), /PostPollerFailed/);
  assert.deepEqual(errors[0], ['Post polling failed', { code: 'MissingSetting:AzureWebJobsStorage', status: undefined }]);
});
