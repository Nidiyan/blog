const { createHash, createHmac, timingSafeEqual } = require('node:crypto');

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function validToken(storedHash, token) {
  return typeof storedHash === 'string' && /^[a-f0-9]{64}$/.test(storedHash)
    && typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
    && timingSafeEqual(Buffer.from(storedHash, 'hex'), Buffer.from(hash(token), 'hex'));
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)
    ? email : null;
}

function announcementToken(storedHash, id) {
  if (typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/.test(storedHash)
    || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
    throw Object.assign(new Error('InvalidUnsubscribeState'), { code: 'InvalidUnsubscribeState' });
  }
  // The private random-token hash signs a distinct token without rotating old links.
  return createHmac('sha256', Buffer.from(storedHash, 'hex'))
    .update(`post-announcement-unsubscribe:${id}`).digest('hex');
}

function validAnnouncementToken(storedHash, id, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)
    || typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/.test(storedHash)
    || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) return false;
  return timingSafeEqual(Buffer.from(announcementToken(storedHash, id), 'hex'), Buffer.from(token, 'hex'));
}

module.exports = { hash, validToken, normalizeEmail, announcementToken, validAnnouncementToken };
