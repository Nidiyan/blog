const { test } = require('node:test');
const assert = require('node:assert/strict');
const { confirmationEmail } = require('../src/presentation');

test('email preserves plain-text links and escapes attribute values in HTML', () => {
  const confirm = 'https://example.com/api/confirm?id=123&token="><img src=x>';
  const unsubscribe = 'https://example.com/api/unsubscribe?id=123&token=abc';
  const content = confirmationEmail(confirm, unsubscribe);
  assert.ok(content.plainText.includes(confirm));
  assert.ok(content.plainText.includes(unsubscribe));
  assert.ok(content.html.includes('href="https://example.com/api/confirm?id=123&amp;token=&quot;&gt;&lt;img src=x&gt;"'));
  assert.ok(content.html.includes('href="https://example.com/api/unsubscribe?id=123&amp;token=abc"'));
  assert.doesNotMatch(content.html, /<img|<script|<form/);
});
