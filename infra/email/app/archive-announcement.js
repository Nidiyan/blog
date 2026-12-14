const { readFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { readPost } = require('./announce');
const { announcementEmail } = require('./src/presentation');

function archiveAnnouncement(slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error('InvalidPostSlug');
  }
  const path = `public/posts/${slug}.html`;
  const post = readPost(path, readFileSync(path, 'utf8'));
  const content = announcementEmail(post, '{{UNSUBSCRIBE_URL}}');
  const base = `infra/email/archive/${slug}`;
  mkdirSync('infra/email/archive', { recursive: true });
  writeFileSync(`${base}.html`, `${content.html}\n`);
  writeFileSync(`${base}.txt`, `Subject: ${content.subject}\n\n${content.plainText}\n`);
  return base;
}

if (require.main === module) {
  try {
    const base = archiveAnnouncement(process.argv[2]);
    console.log(`Archived email preview: ${base}.html and ${base}.txt`);
  } catch (error) {
    console.error('Email archive failed', { code: error.code || error.message });
    process.exitCode = 1;
  }
}

module.exports = { archiveAnnouncement };
