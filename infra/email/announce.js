const { execFileSync } = require('node:child_process');
const { readFileSync, appendFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const { postPath, readPost } = require('./app/src/posts');

const failure = code => Object.assign(new Error(code), { code });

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
    const response = await fetchPage(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) });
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
  for (const name of ['AzureWebJobsStorage', 'EMAIL_CONNECTION_STRING', 'EMAIL_SENDER', 'PUBLIC_BASE_URL']) {
    if (!process.env[name]) throw failure(`MissingSetting:${name}`);
  }
  const { TableClient } = require('./app/node_modules/@azure/data-tables');
  const { EmailClient } = require('./app/node_modules/@azure/communication-email');
  const { sendAnnouncement } = require('./app/src/announcements');
  const table = TableClient.fromConnectionString(process.env.AzureWebJobsStorage, 'Subscribers');
  const sender = new EmailClient(process.env.EMAIL_CONNECTION_STRING);
  for (const post of posts) {
    await waitForPublication(post);
    const counts = await sendAnnouncement({
      post, table, sender, senderAddress: process.env.EMAIL_SENDER, publicBaseUrl: process.env.PUBLIC_BASE_URL
    });
    summary(`${post.url}: ${counts.accepted} accepted, ${counts.previouslyAccepted} already accepted, ${counts.skipped} skipped.`);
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
