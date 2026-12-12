const { test } = require('node:test');
const assert = require('node:assert/strict');
const { page, confirmationEmail } = require('../src/presentation');

test('email preserves plain-text links and escapes attribute values in HTML', () => {
  const confirm = 'https://example.com/api/confirm?id=123&token="><img src=x>';
  const unsubscribe = 'https://example.com/api/unsubscribe?id=123&token=abc';
  const content = confirmationEmail(confirm, unsubscribe);
  assert.ok(content.plainText.includes(confirm));
  assert.ok(content.plainText.includes(unsubscribe));
  assert.ok(content.html.includes('href="https://example.com/api/confirm?id=123&amp;token=&quot;&gt;&lt;img src=x&gt;"'));
  assert.ok(content.html.includes('href="https://example.com/api/unsubscribe?id=123&amp;token=abc"'));
  assert.doesNotMatch(content.html, /<img src=x|<script|<form/);
  const images = [...content.html.matchAll(/<img\b[^>]*>/g)].map(match => match[0]);
  assert.deepEqual(images, ['<img src="https://nidiyan.com/smiley.png" width="56" height="56" alt="" style="display:block;border:0;">']);
});

test('email explains the confirmation step and cancellation in both formats without subscription language', () => {
  const content = confirmationEmail('https://example.com/confirm', 'https://example.com/leave');
  for (const body of [content.plainText, content.html.replace(/<[^>]*>/g, '')]) {
    assert.match(body, /From Nidiyan/);
    assert.doesNotMatch(body, /Letters from Nidiyan|Thanks for reading/);
    assert.match(body, /Yes, keep me posted/);
    assert.match(body, /24 hours/);
    assert.match(body, /Opening this link adds you to the list for new posts/);
    assert.match(body, /won't be added unless you open the confirmation link/);
    assert.match(body, /Cancel this request or stop emails/);
    assert.doesNotMatch(body, /subscri(?:be|ption)/i);
  }
  assert.doesNotMatch(content.subject, /subscri(?:be|ption)/i);
});

test('letter pages preserve private token-page protections and accessible structure', () => {
  const response = page('<h1>A letter</h1><p>Hello.</p>');
  assert.equal(response.status, 200);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(response.headers['Referrer-Policy'], 'no-referrer');
  assert.match(response.headers['Content-Security-Policy'], /form-action 'self'/);
  assert.match(response.body, /href="#main"/);
  assert.match(response.body, /<main id="main"/);
  assert.match(response.body, /<title>Letters - Nidiyan<\/title>/);
  assert.match(response.body, /<p class="letter-from">From Nidiyan<\/p>/);
  assert.doesNotMatch(response.body, /Thanks for reading|class="signoff"/);
  assert.equal(page('<h1>Try again</h1>', 400).status, 400);
});
