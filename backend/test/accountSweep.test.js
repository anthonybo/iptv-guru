/**
 * Background stream-test sweep and the user's-work-first rule (2026-11-25):
 * services/accountSweep, services/foregroundWork. Runs against iptvguru_test
 * (database parts skipped without it). No provider is contacted: the account
 * check is replaced.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.FOREGROUND_QUIET_MS = '200';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const foreground = require('../services/foregroundWork');
const accountCheck = require('../services/accountCheckService');
const sweep = require('../services/accountSweep');
const processEvents = require('../services/processEvents');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("the user's own work aborts a background check and holds new ones off for a while", async () => {
    const signal = foreground.backgroundSignal();
    assert.strictEqual(foreground.yielding(), false);
    foreground.touch();
    assert.strictEqual(signal.aborted, true);
    assert.strictEqual(foreground.yielding(), true);
    await sleep(250);
    assert.strictEqual(foreground.yielding(), false);
    assert.strictEqual(foreground.backgroundSignal().aborted, false, 'a fresh signal once quiet again');
});

// --- the sweep's order (database) ---
const USER = 992300, NEVER = 992301, OLD = 992302, OLDER_TRIED = 992303, FRESH = 992304, PLAYING = 992305, EXPIRED = 992306;
const ids = [NEVER, OLD, OLDER_TRIED, FRESH, PLAYING, EXPIRED];
let available = false;
const cleanup = async () => {
    await pg.query('DELETE FROM multiview_streams WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM iptv_sources WHERE id = ANY($1)', [ids]);
    await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};

before(async () => {
    try { await pg.query('SELECT 1 FROM source_sweep_tries LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED db tests: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'sweep', 'sweep@x.invalid', 'x')`, [USER]);
    const expired = String(Math.floor(Date.now() / 1000) - 86400);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password, exp_date) VALUES
        ($1, $7, 'never', 'xtream', 'http://never.tv', 'u', 'p', NULL),
        ($2, $7, 'old', 'xtream', 'http://old.tv', 'u', 'p', NULL),
        ($3, $7, 'older-tried', 'xtream', 'http://tried.tv', 'u', 'p', NULL),
        ($4, $7, 'fresh', 'xtream', 'http://fresh.tv', 'u', 'p', NULL),
        ($5, $7, 'playing', 'xtream', 'http://playing.tv', 'u', 'p', NULL),
        ($6, $7, 'expired', 'xtream', 'http://expired.tv', 'u', 'p', $8)`, [...ids, USER, expired]);
    await pg.query(`INSERT INTO source_stream_tests (source_id, passed, tested, tested_at) VALUES
        ($1, 5, 5, now() - interval '20 days'), ($2, 5, 5, now() - interval '30 days'),
        ($3, 5, 5, now() - interval '1 day'), ($4, 5, 5, now() - interval '40 days')`, [OLD, OLDER_TRIED, FRESH, PLAYING]);
    // Tried two days ago without learning anything: its 30-day-old test no longer makes it first.
    await pg.query(`INSERT INTO source_sweep_tries (source_id, tried_at, outcome) VALUES ($1, now() - interval '2 days', 'not kept: all connections in use')`, [OLDER_TRIED]);
    await pg.query(`INSERT INTO multiview_streams (user_id, channel_id, name, url, source_id, source_type) VALUES ($1, 'c1', 'x', 'x', $2, 'xtream')`, [USER, PLAYING]);
});
after(async () => { if (available) await cleanup(); await pg.pool.end(); });

test('longest untested first: never tested, then oldest test; skips fresh, playing, expired and just-tried', async (t) => {
    if (!available) return t.skip();
    const order = [];
    for (let i = 0; i < 4; i++) {
        const a = await sweep.nextAccount({ userId: USER });
        if (!a || !ids.includes(a.id)) break;
        order.push(a.id);
        await pg.query(`INSERT INTO source_sweep_tries (source_id, tried_at, outcome) VALUES ($1, now(), 'test')
                        ON CONFLICT (source_id) DO UPDATE SET tried_at = now()`, [a.id]);
    }
    assert.deepStrictEqual(order, [NEVER, OLD]);
});

test("a verify of the user's top accounts ends the sweep's test, which then doesn't count", async (t) => {
    if (!available) return t.skip();
    const real = accountCheck.checkAccount;
    const begun = {};
    const started = new Promise((r) => { begun.now = r; });
    accountCheck.checkAccount = (entry, signal) => new Promise((resolve) => {
        begun.now(signal);
        signal.addEventListener('abort', () => resolve({ stream: 'fails' }));
    });
    try {
        await sleep(250); // past the user's own work of the first test
        // The test above tried them all; on an empty database there would be no account to test.
        await pg.query('DELETE FROM source_sweep_tries WHERE source_id = $1', [NEVER]);
        const row = await sweep.nextAccount();
        assert.ok(row, 'an account waits for its test');
        const tick = sweep.tick();
        const signal = await started;
        const tests = async () => (await pg.query('SELECT count(*)::int AS n FROM source_sweep_tries WHERE source_id = $1 AND tried_at > now() - interval \'2 seconds\'', [row.id])).rows[0].n;
        processEvents.emit('verifying', { userId: row.user_id + 1 });
        assert.strictEqual(signal.aborted, false, "someone else's is no reason");
        processEvents.emit('verifying', { userId: row.user_id });
        assert.strictEqual(signal.aborted, true);
        await tick;
        assert.strictEqual(await tests(), 0);
    } finally { accountCheck.checkAccount = real; }
});

test("a sweep tick does nothing while the user's own work is going", async (t) => {
    if (!available) return t.skip();
    const real = accountCheck.checkAccount;
    let called = 0;
    accountCheck.checkAccount = async () => { called += 1; return { stream: 'plays', streamPasses: 1, streamSamples: 1, streamResults: [] }; };
    try {
        foreground.touch();
        await sweep.tick();
        assert.strictEqual(called, 0);
    } finally { accountCheck.checkAccount = real; }
});
