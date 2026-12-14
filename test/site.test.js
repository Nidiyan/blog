const assert = require('node:assert/strict');
const { readdirSync, readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const publicDir = path.resolve(__dirname, '../public');
const pages = readdirSync(publicDir, { recursive: true })
  .filter(file => file.endsWith('.html'));

test('the site includes home, posts, about, and an error page', () => {
  for (const file of ['index.html', 'posts.html', 'about.html', '404.html']) {
    assert.ok(pages.includes(file), `Missing ${file}`);
  }
});

test('the homepage has the public blog identity and structured SEO metadata', () => {
  const html = readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  assert.match(html, /<title>Nidiyan's blog :\)<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/nidiyan\.com\/">/);
  assert.match(html, /<meta property="og:type" content="website">/);
  assert.match(html, /<script type="application\/ld\+json">/);
});

test('homepage introduction keeps its title without a remote hero image', () => {
  const html = readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  const hero = html.match(/<section class="hero"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.match(hero, /<h1 id="intro"><span class="hero-name">nids<\/span> <em>writing<\/em>/);
  assert.doesNotMatch(html, /<img|hero-photo|commons\.wikimedia\.org/);
  assert.doesNotMatch(hero, /<br/);
});

test('the public site includes a crawlable sitemap and robots policy', () => {
  const sitemap = readFileSync(path.join(publicDir, 'sitemap.xml'), 'utf8');
  const robots = readFileSync(path.join(publicDir, 'robots.txt'), 'utf8');
  assert.match(sitemap, /<loc>https:\/\/nidiyan\.com\/<\/loc>/);
  assert.match(robots, /Allow: \//);
  assert.match(robots, /Sitemap: https:\/\/nidiyan\.com\/sitemap\.xml/);
});

for (const page of pages) {
  const html = readFileSync(path.join(publicDir, page), 'utf8');

  test(`${page} has accessible page structure and metadata`, () => {
    assert.match(html, /<!doctype html>/i);
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<meta name="viewport"/);
    assert.match(html, /<meta name="description" content="[^"]+">/);
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.equal((html.match(/<h1(?:\s|>)/g) || []).length, 1);
    assert.match(html, /href="#main"/);
    assert.match(html, /<main id="main"/);
    assert.match(html, /<nav aria-label="Main navigation">/);
    assert.match(html, /href="\/styles.css"/);
    assert.match(html, /<head>[\s\S]*<link rel="icon" type="image\/svg\+xml" sizes="any" href="\/favicon\.svg">[\s\S]*<\/head>/);
  });

  test(`${page} only links to existing local files and anchors`, () => {
    for (const [, href] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https:|mailto:)/.test(href)) continue;
      if (href.startsWith('#')) {
        assert.ok(html.includes(`id="${href.slice(1)}"`), `Missing anchor ${href}`);
        continue;
      }
      assert.ok(href.startsWith('/'), `Expected root-relative URL: ${href}`);
      const target = href === '/' ? 'index.html' : href.slice(1);
      assert.ok(existsSync(path.join(publicDir, target)), `Broken link ${href}`);
    }
  });
}

test('signup is hosted on the blog and disabled until configured', () => {
  const html = readFileSync(path.join(publicDir, 'subscribe.html'), 'utf8');
  assert.match(html, /<form id="subscription-form"/);
  assert.match(html, /type="email"[^>]+disabled/);
  assert.match(html, /<button[^>]+disabled/);
  assert.match(html, /role="status"/);
  assert.match(html, /<span class="letter-from">From Nidiyan<\/span>/);
  assert.doesNotMatch(html, /Thanks for reading|letter-signoff|Letters from Nidiyan/);
  const config = readFileSync(path.join(publicDir, 'subscription-config.js'), 'utf8');
  assert.doesNotMatch(config, /SECRET|CONNECTION_STRING/);
});

test('signup entry points use non-commercial language for visible text', () => {
  for (const page of ['subscribe.html', 'index.html', 'about.html']) {
    const html = readFileSync(path.join(publicDir, page), 'utf8');
    const visibleText = html.replace(/<[^>]*>/g, '');
    assert.doesNotMatch(visibleText, /subscri(?:be|ption)/i);
    assert.match(html, /<button[^>]+type="submit"[^>]*>Keep me posted/);
  }
});

test('signup runs hidden bot protection only on submit and sends only after verification', async () => {
  const button = { disabled: true };
  const email = { disabled: true };
  const status = { textContent: '' };
  let submit, script, options, executions = 0;
  const requests = [];
  const form = {
    querySelector: selector => selector === 'button' ? button : email,
    addEventListener: (_, callback) => { submit = callback; },
    reset() {}
  };
  runInNewContext(readFileSync(path.join(publicDir, 'subscribe.js'), 'utf8'), {
    window: {
      blogSubscription: { endpoint: 'https://example.com/api/subscribe', turnstileSiteKey: 'public-key' },
      turnstile: {
        render: (_, settings) => { options = settings; return 0; },
        execute: () => { executions++; },
        reset() {}
      }
    },
    document: {
      getElementById: id => id === 'subscription-form' ? form : status,
      createElement: () => ({}),
      head: { appendChild: element => { script = element; } }
    },
    FormData: class { *[Symbol.iterator]() { yield ['email', 'reader@example.com']; } },
    URLSearchParams,
    AbortSignal,
    fetch: async (_, request) => { requests.push(request); return { ok: true }; }
  });
  script.onload();
  assert.equal(email.disabled, false);
  assert.equal(button.disabled, false);
  assert.equal(options.appearance, 'execute');
  assert.equal(options.execution, 'execute');
  assert.equal(executions, 0);
  options.callback('unsolicited-token');
  assert.equal(requests.length, 0);
  const event = { preventDefault() {} };
  submit(event);
  submit(event);
  assert.equal(executions, 1);
  assert.equal(button.disabled, true);
  assert.equal(requests.length, 0);
  options['error-callback']();
  assert.equal(button.disabled, false);
  submit(event);
  assert.equal(executions, 2);
  options.callback('verified-token');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.get('cf-turnstile-response'), 'verified-token');
  assert.equal(button.disabled, false);
  assert.match(status.textContent, /an email will arrive/);
});

test('archive cards keep post titles, dates, and read links consistent without taglines', () => {
  const archive = readFileSync(path.join(publicDir, 'posts.html'), 'utf8');
  const cards = [...archive.matchAll(/<article class="post-card">([\s\S]*?)<\/article>/g)];
  assert.ok(cards.length > 0);
  for (const [, card] of cards) {
    const [, href, title] = card.match(/<h2><a href="([^"]+)">([^<]+)<\/a><\/h2>/);
    const post = readFileSync(path.join(publicDir, href.slice(1)), 'utf8');
    assert.ok(post.includes(`<h1>${title}</h1>`), `Post heading differs from archive: ${href}`);
    assert.ok(post.includes(`<title>${title} — Nidiyan</title>`), `Page title differs from archive: ${href}`);
    assert.ok(post.includes(`<meta property="og:title" content="${title} — Nidiyan">`));
    assert.equal(card.match(/<time[^>]*>[^<]+<\/time>/)[0], post.match(/<time[^>]*>[^<]+<\/time>/)[0]);
    assert.ok(card.includes(`<a class="text-link" href="${href}">Read the post`));
    assert.doesNotMatch(card, /<p(?! class="eyebrow")/);
  }
});

test('homepage offers post exploration, signup, and only the latest post', () => {
  const signup = readFileSync(path.join(publicDir, 'subscribe.html'), 'utf8');
  assert.match(signup, /Leave your email, and I'll let you know next time I post!/);
  assert.doesNotMatch(signup, /stored privately in Azure|Cloudflare Turnstile helps/);
  const home = readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  const callout = home.indexOf('<section class="home-signup"');
  const explore = home.indexOf('<a class="text-link home-all-posts" href="/posts.html">All posts');
  const latest = home.indexOf('<article class="post-card home-latest"');
  assert.ok(latest >= 0 && explore > latest && callout > explore);
  const cards = [...home.matchAll(/<article class="post-card[^"]*"[^>]*>([\s\S]*?)<\/article>/g)];
  assert.equal(cards.length, 1);
  const archive = readFileSync(path.join(publicDir, 'posts.html'), 'utf8');
  const newest = archive.match(/<article class="post-card">([\s\S]*?)<\/article>/)[1];
  assert.equal(cards[0][1].match(/<time[^>]*>[^<]+<\/time>/)[0], newest.match(/<time[^>]*>[^<]+<\/time>/)[0]);
  assert.equal(cards[0][1].match(/<h2[^>]*>(.*?)<\/h2>/)[1], newest.match(/<h2>(.*?)<\/h2>/)[1]);
  const section = home.slice(callout, home.indexOf('</main>'));
  assert.match(section, /<form id="subscription-form"/);
  assert.match(section, /name="email" type="email"/);
  assert.match(section, /type="submit"/);
  assert.match(section, /id="bot-check"/);
  assert.match(section, /id="subscription-status" role="status"/);
  assert.match(section, /<div class="signup-row">\s*<input[^>]+>\s*<button[^>]+type="submit"/);
  assert.match(section, /aria-describedby="subscription-note"/);
  assert.match(section, /id="subscription-note" class="subscription-note">Just new posts\. You can stop the emails any time\./);
  assert.doesNotMatch(section, /href="\/subscribe.html"/);
  assert.match(home, /src="\/subscribe.js" defer/);
});

test('home and About have compact inline signup forms with accessible labels', () => {
  for (const page of ['index.html', 'about.html']) {
    const html = readFileSync(path.join(publicDir, page), 'utf8');
    assert.match(html, /New posts, by email\./);
    assert.equal((html.match(/<form id="subscription-form"/g) || []).length, 1);
    assert.match(html, /<label class="visually-hidden" for="subscription-email">Email address<\/label>/);
    assert.match(html, /id="subscription-email" name="email" type="email"/);
    assert.match(html, /id="bot-check"/);
    assert.match(html, /id="subscription-status" role="status"/);
    assert.match(html, /src="\/subscription-config.js" defer/);
    assert.match(html, /src="\/subscribe.js" defer/);
  }
  const about = readFileSync(path.join(publicDir, 'about.html'), 'utf8');
  assert.ok(about.indexOf('connect-subscription') > about.indexOf('class="social-links"'));
});

test('About offers social links in the requested order and other pages remain script-free', () => {
  const html = readFileSync(path.join(publicDir, 'about.html'), 'utf8');
  const links = [...html.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)/g)]
    .map(([, href, label]) => ({ href, label: label.trim() }));
  assert.deepEqual(
    links.filter(({ label }) => ['Instagram', 'LinkedIn', 'GitHub', 'Email'].includes(label)),
    [
      { href: 'https://www.instagram.com/nidiyan_', label: 'Instagram' },
      { href: 'https://www.linkedin.com/in/nidiyan', label: 'LinkedIn' },
      { href: 'https://www.github.com/nidiyan', label: 'GitHub' },
      { href: 'mailto:nidrunescape@gmail.com', label: 'Email' }
    ]
  );
  for (const page of pages.filter(page => !['subscribe.html', 'index.html', 'about.html'].includes(page))) {
    const content = readFileSync(path.join(publicDir, page), 'utf8');
    assert.doesNotMatch(content, /<form/i);
    assert.doesNotMatch(content, /<script(?! type="application\/ld\+json")/i);
  }
});
