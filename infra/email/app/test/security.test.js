const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hash, validToken, normalizeEmail, announcementToken, validAnnouncementToken } = require('../src/security');

test('confirmation tokens must match and be well formed', () => {
  const token = 'ab'.repeat(32);
  assert.equal(validToken(hash(token), token), true);
  assert.equal(validToken(hash(token), 'cd'.repeat(32)), false);
  assert.equal(validToken('', token), false);
  assert.equal(validToken(hash(token), null), false);
  assert.equal(validToken(hash(token), token + '0'), false);
});

test('email input is normalized and rejects header/markup injection', () => {
  assert.equal(normalizeEmail(' Reader@Example.com '), 'reader@example.com');
  for (const input of [null, 'missing-at', 'a@b.com\r\nBcc: other@b.com', '<a>@b.com', `${'a'.repeat(250)}@b.com`]) {
    assert.equal(normalizeEmail(input), null);
  }
});

test('announcement unsubscribe tokens bind to the subscriber and existing private token hash', () => {
  const stored = hash('ab'.repeat(32));
  const id = hash('reader@example.com');
  const token = announcementToken(stored, id);
  assert.equal(validAnnouncementToken(stored, id, token), true);
  assert.equal(validAnnouncementToken(stored, hash('other@example.com'), token), false);
  assert.equal(validAnnouncementToken(hash('cd'.repeat(32)), id, token), false);
  assert.equal(validToken(stored, token), false);
  for (const invalid of [null, '', 'bad', '0'.repeat(64)]) {
    assert.equal(validAnnouncementToken(stored, id, invalid), false);
  }
  assert.equal(validAnnouncementToken('', id, token), false);
  assert.equal(validAnnouncementToken(stored, '', token), false);
  assert.throws(() => announcementToken('', id), /InvalidUnsubscribeState/);
});
