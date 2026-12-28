#!/usr/bin/env node
/**
 * npm run x-login — copy your x.com login from Chrome into X_COOKIES (backend/.env), then
 * restart the backend, so the multiview "Live chatter" panel can search X again.
 *
 * Why (2026-11-28): the panel went empty for days because X stopped accepting the saved
 * session; renewing it meant copying two cookies out of DevTools by hand. Log in at x.com
 * in Chrome, run this, and it's done. macOS asks once to let it read "Chrome Safe Storage"
 * (the key Chrome encrypts its cookies with): allow it. Nothing is printed but lengths.
 *
 * Reads only auth_token and ct0 for x.com, from a copy of the profile's Cookies database
 * (Chrome keeps the original locked while it runs). macOS only.
 */
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CHROME_DIR = path.join(os.homedir(), 'Library/Application Support/Google/Chrome');
const ENV_FILE = path.join(__dirname, '..', '.env');
const SERVER_JS = path.join(__dirname, '..', 'server.js');
const NAMES = ['auth_token', 'ct0'];

/**
 * Chrome on macOS: "v10" + AES-128-CBC (key = PBKDF2(safe-storage password, "saltysalt",
 * 1003, 16, sha1), IV = 16 spaces). Databases at meta version 24 and up put a SHA-256 of
 * the cookie's host in front of the value.
 */
function decrypt(encHex, password, dbVersion) {
  const buf = Buffer.from(encHex, 'hex');
  if (buf.subarray(0, 3).toString() !== 'v10') throw new Error('not a v10 cookie');
  const key = crypto.pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
  const d = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  let out = Buffer.concat([d.update(buf.subarray(3)), d.final()]);
  if (dbVersion >= 24) out = out.subarray(32);
  return out.toString('utf8');
}

/** X_COOKIES="..." set in the .env text, replacing an existing line. */
function withCookies(envText, value) {
  const line = `X_COOKIES="${value}"`;
  const lines = envText.split('\n').filter((l) => !/^\s*X_COOKIES=/.test(l));
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.length ? `${lines.join('\n')}\n${line}\n` : `${line}\n`;
}

const sql = (db, q) => execFileSync('/usr/bin/sqlite3', ['-readonly', '-separator', '\t', db, q], { encoding: 'utf8' }).trim();

function main() {
  if (process.platform !== 'darwin') throw new Error('macOS only');
  const profiles = fs.readdirSync(CHROME_DIR).filter((d) => d === 'Default' || /^Profile \d+$/.test(d));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xlogin-'));
  try {
    // The profile with the most recently used x.com login.
    let best = null;
    for (const p of profiles) {
      const src = path.join(CHROME_DIR, p, 'Cookies');
      if (!fs.existsSync(src)) continue;
      const db = path.join(tmp, `${p.replace(/\W/g, '_')}.db`);
      fs.copyFileSync(src, db);
      const rows = sql(db, `SELECT name, hex(encrypted_value), last_access_utc FROM cookies WHERE host_key IN ('.x.com','x.com') AND name IN ('auth_token','ct0')`);
      const found = Object.fromEntries(rows.split('\n').filter(Boolean).map((r) => { const [n, hex, at] = r.split('\t'); return [n, { hex, at: Number(at) }]; }));
      if (!NAMES.every((n) => found[n])) continue;
      const at = Math.max(...NAMES.map((n) => found[n].at));
      if (!best || at > best.at) best = { profile: p, db, found, at };
    }
    if (!best) throw new Error('No x.com login found in Chrome. Log in at https://x.com in Chrome first, then run this again.');

    const version = Number(sql(best.db, "SELECT value FROM meta WHERE key = 'version'")) || 0;
    let password;
    try {
      password = execFileSync('/usr/bin/security', ['find-generic-password', '-w', '-s', 'Chrome Safe Storage', '-a', 'Chrome'], { encoding: 'utf8' }).trim();
    } catch (_) {
      throw new Error('macOS did not allow reading "Chrome Safe Storage". Run again and click Allow.');
    }
    const values = Object.fromEntries(NAMES.map((n) => [n, decrypt(best.found[n].hex, password, version)]));
    if (!/^[0-9a-f]{20,}$/i.test(values.auth_token) || !/^[0-9a-f]{20,}$/i.test(values.ct0)) {
      throw new Error('The cookies did not decrypt to what X uses (hex). Nothing was written.');
    }

    const envText = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '';
    fs.writeFileSync(ENV_FILE, withCookies(envText, `auth_token=${values.auth_token}; ct0=${values.ct0}`), { mode: 0o600 });
    console.log(`✅ X_COOKIES updated from Chrome (${best.profile}): auth_token ${values.auth_token.length} chars, ct0 ${values.ct0.length} chars. Values not printed.`);

    // The backend reads .env at start; touching server.js makes nodemon restart it.
    const now = new Date();
    fs.utimesSync(SERVER_JS, now, now);
    console.log('↻ Restarting the backend (live tiles reconnect in a few seconds). Live chatter should fill within a minute.');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try { main(); } catch (e) { console.error(`❌ ${e.message}`); process.exit(1); }
}

module.exports = { decrypt, withCookies };
