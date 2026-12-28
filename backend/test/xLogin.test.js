/**
 * npm run x-login (2026-11-28): Chrome's macOS cookie format, and the .env update.
 * scripts/xLogin.js. Synthetic values only; nothing reads Chrome here.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { decrypt, withCookies } = require('../scripts/xLogin');

const encrypt = (plain, password, hostHash) => {
  const key = crypto.pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
  const c = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  const body = Buffer.concat([hostHash || Buffer.alloc(0), Buffer.from(plain)]);
  return Buffer.concat([Buffer.from('v10'), c.update(body), c.final()]).toString('hex');
};

test('decrypts a Chrome v10 cookie, with and without the host hash newer databases add', () => {
  const v = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
  assert.strictEqual(decrypt(encrypt(v, 'pw'), 'pw', 23), v);
  const hash = crypto.createHash('sha256').update('.x.com').digest();
  assert.strictEqual(decrypt(encrypt(v, 'pw', hash), 'pw', 24), v);
  assert.throws(() => decrypt(encrypt(v, 'pw'), 'wrong', 23));
});

test('replaces the X_COOKIES line and leaves the rest of .env alone', () => {
  const env = 'PORT=5001\nX_COOKIES="auth_token=old; ct0=old"\nOTHER=1\n';
  assert.strictEqual(withCookies(env, 'auth_token=new; ct0=new'), 'PORT=5001\nOTHER=1\nX_COOKIES="auth_token=new; ct0=new"\n');
  assert.strictEqual(withCookies('', 'a=b'), 'X_COOKIES="a=b"\n');
});
