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

test('homepage introduction supports a desktop image and naturally wrapping title', () => {
  const html = readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  const hero = html.match(/<section class="hero"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.match(hero, /<h1 id="intro"><span class="hero-name">nids<\/span> <em>writing<\/em>/);
  assert.match(hero, /href="\/posts.html"/);
  assert.match(hero, /<figure class="hero-photo">/);
  assert.match(hero, /src="https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/Autumn_leaves_in_Bird_Park%2C_Mount_Lebanon\.jpg"/);
  assert.match(hero, /alt="Autumn leaves in a forest"/);
  assert.match(hero, /loading="lazy"/);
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
      const pathname = href.split(/[?#]/)[0];
      const target = pathname === '/' ? 'index.html' : pathname.slice(1);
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
  const config = readFileSync(path.join(publicDir, 'subscription-config.js'), 'utf8');
  assert.doesNotMatch(config, /SECRET|CONNECTION_STRING/);
});

function loadSignup(config) {
  const status = { textContent: 'Subscriptions are not open yet.' };
  let replacement;
  const form = { replaceWith(element) { replacement = element; } };
  runInNewContext(readFileSync(path.join(publicDir, 'subscribe.js'), 'utf8'), {
    window: { blogSubscription: config },
    document: {
      getElementById: id => id === 'subscription-form' ? form : status,
      createElement: () => ({
        dataset: {},
        children: [],
        appendChild(element) { this.children.push(element); }
      })
    },
    URL,
    URLSearchParams
  });

  test('newsletter mock enables a local journey without loading Kit or sending data', () => {
    const email = { disabled: true };
    const button = { disabled: true };
    const status = {};
    let submit, destination, notice;
    runInNewContext(readFileSync(path.join(publicDir, 'subscribe.js'), 'utf8'), {
      window: { location: {
        search: '?newsletter-mock=1',
        assign(url) { destination = url; }
      } },
      document: {
        getElementById: id => id === 'subscription-form' ? {
          before(element) { notice = element; },
          querySelector: selector => selector === 'input' ? email : button,
          addEventListener(event, callback) { assert.equal(event, 'submit'); submit = callback; }
        } : status,
        createElement: () => ({})
      },
      URLSearchParams
    });
    assert.equal(email.disabled, false);
    assert.equal(button.disabled, false);
    assert.match(notice.textContent, /no email is sent or saved/);
    let prevented = false;
    submit({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(destination, '/newsletter-preview.html#check-inbox');
  });
  return { status, replacement };
}

test('signup stays disabled without Kit configuration and never falls back to Azure', () => {
  for (const config of [undefined, {}, { kitFormUid: '', kitFormScriptUrl: '' },
    { endpoint: 'https://test.azurewebsites.net/api/subscribe', turnstileSiteKey: 'old-key' }]) {
    const { status, replacement } = loadSignup(config);
    assert.equal(replacement, undefined);
    assert.equal(status.textContent, 'Subscriptions are not open yet.');
  }
});

test('signup mounts the official Kit embed and reports loading failure', () => {
  const { status, replacement } = loadSignup({
    kitFormUid: 'example123',
    kitFormScriptUrl: 'https://example.kit.com/example123/index.js'
  });
  assert.equal(replacement.className, 'kit-signup');
  assert.match(status.textContent, /Loading/);
  const [script] = replacement.children;
  assert.equal(script.async, true);
  assert.equal(script.dataset.uid, 'example123');
  assert.equal(script.src, 'https://example.kit.com/example123/index.js');
  script.onload();
  assert.equal(status.textContent, '');
  script.onerror();
  assert.match(status.textContent, /could not load/);
});

test('signup rejects incomplete, non-provider, or unsafe script configuration', () => {
  for (const kitFormScriptUrl of [
    '', 'not a URL', 'http://example.kit.com/test/index.js',
    'https://kit.com.attacker.example/test/index.js',
    'https://example.kit.com@attacker.example/test/index.js',
    'https://user:password@example.kit.com/test/index.js',
    'https://example.kit.com:444/test/index.js',
    'https://example.kit.com/test/index.js?key=secret',
    'https://example.kit.com/test/index.js#fragment',
    'https://example.kit.com/test'
  ]) {
    const { status, replacement } = loadSignup({ kitFormUid: 'test', kitFormScriptUrl });
    assert.equal(replacement, undefined);
    assert.match(status.textContent, /configuration is invalid/);
  }
  const { status, replacement } = loadSignup({
    kitFormScriptUrl: 'https://example.kit.com/test/index.js'
  });
  assert.equal(replacement, undefined);
  assert.match(status.textContent, /configuration is invalid/);
});

test('homepage offers post exploration, signup, and only the latest post', () => {
  const signup = readFileSync(path.join(publicDir, 'subscribe.html'), 'utf8');
  assert.match(signup, /Get new posts straight to your inbox/);
  assert.doesNotMatch(signup, /stored privately in Azure|Cloudflare Turnstile helps/);
  const home = readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  const callout = home.indexOf('<section class="subscription-callout"');
  const explore = home.indexOf('<a class="button" href="/posts.html">Explore the posts');
  assert.ok(explore >= 0 && callout > explore);
  const highlights = home.indexOf('<div class="home-highlights">');
  const latest = home.indexOf('<article class="post-card home-latest"');
  assert.ok(highlights > explore && latest > highlights && callout > latest);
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
  assert.match(section, /id="subscription-status" role="status"/);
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
      { href: 'mailto:nidiyanblog@gmail.com', label: 'Email' }
    ]
  );
  for (const page of pages.filter(page => !['subscribe.html', 'index.html', 'about.html'].includes(page))) {
    const content = readFileSync(path.join(publicDir, page), 'utf8');
    assert.doesNotMatch(content, /<form/i);
    assert.doesNotMatch(content, /<script(?! type="application\/ld\+json")/i);
  }
});
