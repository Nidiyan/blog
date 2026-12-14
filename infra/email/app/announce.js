const { execFileSync } = require('node:child_process');
const { readFileSync, appendFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');

const failure = code => Object.assign(new Error(code), { code });
const postPath = /^public\/posts\/[a-z0-9]+(?:-[a-z0-9]+)*\.html$/;

function decode(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (_entity, key) => {
    if (key.startsWith('#')) {
      const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      if (code > 0x10ffff || code === 0 || (code >= 0xd800 && code <= 0xdfff)) throw failure('InvalidPostEntity');
      return String.fromCodePoint(code);
    }
    return { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }[key.toLowerCase()];
  });
}

function readPost(path, html) {
  if (!postPath.test(path)) throw failure('InvalidPostPath');
  const title = decode(html.match(/<h1\b[^>]*>([^<]+)<\/h1>/i)?.[1] || '').trim();
  const tagline = decode(html.match(/<meta\s+name="email-tagline"\s+content="([^"]*)"\s*\/?>/i)?.[1] || '').trim();
  const url = `https://nidiyan.com/${path.slice('public/'.length)}`;
  if (!tagline) throw failure('MissingEmailTagline');
  if (!title || title.length > 200 || tagline.length > 1000
    || /[\r\n\u0000-\u001f\u007f]/.test(title + tagline)
    || !html.includes(`<link rel="canonical" href="${url}">`)) throw failure('InvalidPostMetadata');
  return { title, tagline, url, html };
}

function addedPosts(before, after, git = args => execFileSync('git', args, { encoding: 'utf8' })) {
  if (![before, after].every(ref => /^[a-f0-9]{40}$/.test(ref)) || /^0+$/.test(before)) {
    throw failure('InvalidCommitRange');
  }
  const paths = git(['diff', '--name-only', '-z', '--diff-filter=A', '--find-renames', before, after,
    '--', 'public/posts/']).split('\0').filter(path => path.endsWith('.html'));
  if (paths.some(path => !postPath.test(path))) throw failure('InvalidPostPath');
  return paths;
}

async function waitForPublication(post, { fetchPage = fetch, sleep = delay, attempts = 40 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const url = new URL(post.url);
    url.searchParams.set('announcement-check', `${Date.now()}-${attempt}`);
    // Transport errors fail explicitly; a pending Pages deployment gets a bounded wait.
    const response = await fetchPage(url, { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(15000) });
    const published = new URL(response.url);
    if (published.origin !== url.origin
      || ![url.pathname, url.pathname.replace(/\.html$/, '')].includes(published.pathname)) {
      throw failure('UnexpectedPostRedirect');
    }
    if (response.ok && await response.text() === post.html) return;
    if (attempt + 1 < attempts) await sleep(15000);
  }
  throw failure('PostNotPublished');
}

async function main() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  if (process.env.GITHUB_EVENT_NAME !== 'push') throw failure('UnsupportedAnnouncementEvent');
  const paths = addedPosts(event.before, event.after);
  const posts = paths.map(path => readPost(path, readFileSync(path, 'utf8')));
  const live = process.env.POST_ANNOUNCEMENTS_ENABLED === 'true';
  const summary = text => {
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  };
  summary(`${live ? 'Live' : 'Dry run'}: ${posts.length} new post(s).`);
  if (!posts.length) return;
  if (!live) {
    for (const post of posts) summary(`Would announce: ${post.url}`);
    return;
  }
  for (const name of ['AzureWebJobsStorage', 'EMAIL_CONNECTION_STRING', 'EMAIL_SENDER', 'PUBLIC_BASE_URL', 'ANNOUNCEMENT_TEST_EMAIL']) {
    if (!process.env[name]) throw failure(`MissingSetting:${name}`);
  }
  const { TableClient } = require('@azure/data-tables');
  const { EmailClient } = require('@azure/communication-email');
  const { sendAnnouncement } = require('./src/announcements');
  const table = TableClient.fromConnectionString(process.env.AzureWebJobsStorage, 'Subscribers');
  const sender = new EmailClient(process.env.EMAIL_CONNECTION_STRING);
  for (const post of posts) {
    await waitForPublication(post);
    const counts = await sendAnnouncement({
      post, table, sender, senderAddress: process.env.EMAIL_SENDER, publicBaseUrl: process.env.PUBLIC_BASE_URL,
      testEmail: process.env.ANNOUNCEMENT_TEST_EMAIL
    });
    summary(`${post.url}: ${counts.accepted} accepted, ${counts.skipped} skipped.`);
  }
}

if (require.main === module) {
  main().catch(error => {
    // SDK messages and bodies can contain addresses or credentials.
    console.error('Post announcement failed', { code: error.code || error.name, status: error.statusCode });
    process.exitCode = 1;
  });
}

module.exports = { addedPosts, readPost, waitForPublication };
