const { TableClient } = require('@azure/data-tables');
const { EmailClient } = require('@azure/communication-email');
const { postPath, readPost } = require('./posts');
const { sendAnnouncement } = require('./announcements');

const failure = code => Object.assign(new Error(code), { code });

function sitemapPosts(xml) {
  if (!xml.includes('<urlset ') || !xml.includes('</urlset>')) throw failure('InvalidPostSitemap');
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map(match => match[1]).filter(url => url.startsWith('https://nidiyan.com/posts/'));
  if (!urls.length || urls.some(url => !postPath.test(`public/${url.slice('https://nidiyan.com/'.length)}`))) {
    throw failure('InvalidPostSitemap');
  }
  return [...new Set(urls)];
}

async function pollPosts({ table, sender, senderAddress, publicBaseUrl, fetchPage = fetch }) {
  const get = async url => {
    const response = await fetchPage(url, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw failure('PublishedSiteFetchFailed');
    return response.text();
  };
  const urls = sitemapPosts(await get('https://nidiyan.com/sitemap.xml'));
  let cursor;
  try {
    cursor = await table.getEntity('post-poller', 'cursor');
  } catch (error) {
    if (error.statusCode !== 404) throw error;
  }
  if (!cursor) {
    await table.createEntity({
      partitionKey: 'post-poller', rowKey: 'cursor', urls: JSON.stringify(urls),
      initializedAt: Date.now()
    });
    return { baselined: urls.length, announced: 0 };
  }
  const known = JSON.parse(cursor.urls);
  if (!Array.isArray(known) || known.some(url => typeof url !== 'string'
    || !postPath.test(`public/${url.slice('https://nidiyan.com/'.length)}`)
    || !url.startsWith('https://nidiyan.com/'))) throw failure('InvalidPollerCursor');
  const added = urls.filter(url => !known.includes(url));
  for (const url of added) {
    const path = `public/${url.slice('https://nidiyan.com/'.length)}`;
    const post = readPost(path, await get(url));
    await sendAnnouncement({ post, table, sender, senderAddress, publicBaseUrl });
  }
  if (added.length) {
    await table.updateEntity({
      partitionKey: 'post-poller', rowKey: 'cursor',
      urls: JSON.stringify([...new Set([...known, ...urls])]), checkedAt: Date.now()
    }, 'Merge', { etag: cursor.etag });
  }
  return { baselined: 0, announced: added.length };
}

async function pollerHandler(_timer, context) {
  if (process.env.POST_POLLER_ENABLED !== 'true') {
    context.log('Post polling disabled');
    return;
  }
  try {
    for (const setting of ['AzureWebJobsStorage', 'EMAIL_CONNECTION_STRING', 'EMAIL_SENDER', 'PUBLIC_BASE_URL']) {
      if (!process.env[setting]) throw failure(`MissingSetting:${setting}`);
    }
    const counts = await pollPosts({
      table: TableClient.fromConnectionString(process.env.AzureWebJobsStorage, 'Subscribers'),
      sender: new EmailClient(process.env.EMAIL_CONNECTION_STRING),
      senderAddress: process.env.EMAIL_SENDER, publicBaseUrl: process.env.PUBLIC_BASE_URL
    });
    context.log('Post polling completed', counts);
  } catch (error) {
    context.error('Post polling failed', { code: error.code || error.name, status: error.statusCode });
    throw failure('PostPollerFailed');
  }
}

module.exports = { sitemapPosts, pollPosts, pollerHandler };
