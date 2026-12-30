/**
 * Free connection slots (2026-11-26): services/vodSlots. A fake provider answers
 * the account API; accounts live in iptvguru_test (skipped without it).
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const pg = require('../services/postgresService');
const { slotsFor, _cache } = require('../services/vodSlots');

const USER = 992700, FULL = 992701, FREE = 992702, REFUSED = 992703, DOWN = 992704;
const ACCOUNTS = { full: { auth: 1, active_cons: '2', max_connections: '2' }, free: { auth: 1, active_cons: '1', max_connections: '2' }, refused: { auth: 0 } };
let available = false, server, base, calls = 0;
const cleanup = async () => { await pg.query('DELETE FROM iptv_sources WHERE user_id = $1', [USER]); await pg.query('DELETE FROM users WHERE id = $1', [USER]); };

before(async () => {
    server = http.createServer((req, res) => { calls += 1; const u = new URL(req.url, 'http://x').searchParams.get('username'); setTimeout(() => res.end(JSON.stringify({ user_info: ACCOUNTS[u] })), 60); }); // slow enough for callers to overlap
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
    try { await pg.query('SELECT 1 FROM iptv_sources LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'slots', 'slots@x.invalid', 'x')`, [USER]);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password) VALUES
        ($1, $5, 'a', 'xtream', $6, 'full', 'p'), ($2, $5, 'b', 'xtream', $6, 'free', 'p'), ($3, $5, 'c', 'xtream', $6, 'refused', 'p'),
        ($4, $5, 'd', 'xtream', 'http://127.0.0.1:1', 'down', 'p')`, [FULL, FREE, REFUSED, DOWN, USER, base]);
});
after(async () => { server.close(); if (available) await cleanup(); await pg.pool.end(); });

test('says which accounts are full with other people, which have a free slot, and asks each only once in a while', async (t) => {
    if (!available) return t.skip();
    _cache.clear();
    const s = await slotsFor(USER, [FULL, FREE, REFUSED, DOWN, 1]); // 1: not this user's, ignored
    assert.deepStrictEqual(s[FULL], { active: 2, max: 2, state: 'full' });
    assert.deepStrictEqual(s[FREE], { active: 1, max: 2, state: 'free' });
    assert.strictEqual(s[REFUSED].state, 'refused');
    assert.strictEqual(s[DOWN].state, 'unknown');
    assert.strictEqual(s[1], undefined);
    const before = calls;
    await slotsFor(USER, [FULL, FREE]);
    assert.strictEqual(calls, before, 'cached');
});

test('Find Alternative probes copies side by side: callers at the same time share one call per account (2026-11-28)', async (t) => {
    if (!available) return t.skip();
    _cache.clear();
    const before = calls;
    const all = await Promise.all([slotsFor(USER, [FULL]), slotsFor(USER, [FULL]), slotsFor(USER, [FULL])]);
    assert.ok(all.every((s) => s[FULL].state === 'full'));
    assert.strictEqual(calls - before, 1);
});
