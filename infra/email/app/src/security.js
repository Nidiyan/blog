const { createHash, timingSafeEqual } = require('node:crypto');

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

module.exports = { hash, validToken, normalizeEmail };
