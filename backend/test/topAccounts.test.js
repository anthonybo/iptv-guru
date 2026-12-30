/**
 * Top accounts (2026-11-25): services/topAccountsService. Ranking is pure;
 * storing and importing stream tests runs against iptvguru_test (skipped
 * without it).
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const top = require('../services/topAccountsService');
const verifier = require('../services/topAccountsVerifier');

const NOW = Date.UTC(2026, 10, 25);
const inDays = (d) => String(Math.round((NOW + d * 864e5) / 1000));
let nextId = 1;
const acct = (over = {}) => ({
    id: nextId++, type: 'xtream', url: 'http://kstv.us:8080', username: `u${nextId}`, password: 'p',
    is_active: true, account_status: 'Active', exp_date: inDays(400), max_connections: 5,
    server_country: 'United States', server_city: 'Ashburn',
    passed: 5, tested: 5, best_height: 1080, median_ms: 1200, usa_channels: 800, ...over,
});

test('one account per server by default, and it says how many it stands for', () => {
    const list = [acct(), acct(), acct(), acct({ url: 'http://tvmate.icu', passed: 4 }), acct({ url: 'http://1tv41.icu', passed: 3 })];
    const r = top.rank(list, { n: 3, now: NOW });
    assert.deepStrictEqual(r.top.map((a) => a.host), ['kstv.us', 'tvmate.icu', '1tv41.icu']);
    assert.strictEqual(r.top[0].siblings, 2);
    const flat = top.rank(list, { n: 3, spread: false, now: NOW });
    assert.deepStrictEqual(flat.top.map((a) => a.host), ['kstv.us', 'kstv.us', 'kstv.us']);
});

test('one panel under two names (same login) counts as one server', () => {
    const list = [
        acct({ url: 'http://iptvgo.cc', username: 'george', password: 'pw' }),
        acct({ url: 'http://xtremedns.live', username: 'george', password: 'pw', passed: 4 }),
        acct({ url: 'http://other.tv', passed: 3 }),
    ];
    const r = top.rank(list, { n: 3, now: NOW });
    assert.deepStrictEqual(r.top.map((a) => a.host), ['iptvgo.cc', 'other.tv']);
    assert.strictEqual(r.top[0].siblings, 1);
});

test('expired, nothing played, disabled and not-Active accounts are left out and counted', () => {
    const list = [acct(), acct({ exp_date: inDays(-3) }), acct({ passed: 0 }), acct({ is_active: false }), acct({ account_status: 'Banned' }), acct({ tested: null, passed: null })];
    const r = top.rank(list, { n: 10, spread: false, now: NOW });
    assert.deepStrictEqual(r.leftOut, { expired: 1, noVideo: 1, inactive: 1, disabled: 1, serverFailing: 0, notVerified: 0 });
    assert.strictEqual(r.ranked, 2);
    assert.strictEqual(r.untested, 1);
    assert.deepStrictEqual(r.untestedIds, [list[5].id]);
});

test('unknown is not zero, but a fully measured account beats an equal guessed one', () => {
    const measured = top.signalsOf(acct(), NOW);
    // Never refreshed (no status): the expiry is truly unknown. (Null + Active means never expires.)
    const noExpiry = top.signalsOf(acct({ exp_date: null, account_status: null }), NOW);
    assert.strictEqual(noExpiry.time, null);
    const a = top.scoreOf(measured), b = top.scoreOf(noExpiry);
    assert.strictEqual(a.known, 1);
    assert.ok(b.known < 1 && b.score < a.score, `${b.score} < ${a.score}`);
    assert.ok(b.score > 50, 'an unknown expiry is not counted as zero');
});

test('an old stream test counts for less than a fresh one', () => {
    const day = 864e5;
    assert.strictEqual(top.freshnessOf(new Date(NOW - 10 * day), NOW), 1);
    assert.ok(Math.abs(top.freshnessOf(new Date(NOW - 90 * day), NOW) - 0.3) < 1e-9);
    const list = [
        acct({ url: 'http://old.tv', tested_at: new Date(NOW - 73 * day), max_connections: 10 }),
        acct({ url: 'http://fresh.tv', tested_at: new Date(NOW - 2 * day) }),
    ];
    const r = top.rank(list, { n: 2, now: NOW });
    assert.deepStrictEqual(r.top.map((a) => a.host), ['fresh.tv', 'old.tv']);
    assert.ok(r.top[1].known < 100);
});

test("a server's fresh failure takes out its accounts with older passes; a later pass clears it", () => {
    const day = 864e5;
    const oldPass = acct({ url: 'http://kstv.us', tested_at: new Date(NOW - 20 * day) });
    const failed = acct({ url: 'http://kstv.us', passed: 0, server_fault: true, tested_at: new Date(NOW - 3600e3) });
    // A login refused (401) on another account says nothing about the server.
    const refused = acct({ url: 'http://kstv.us', passed: 0, server_fault: false, tested_at: new Date(NOW - 600e3) });
    assert.strictEqual(top.rank([oldPass, refused], { n: 5, now: NOW }).leftOut.serverFailing, 0);
    const other = acct({ url: 'http://other.tv', passed: 4 });
    const r = top.rank([oldPass, failed, other], { n: 5, spread: false, now: NOW });
    assert.deepStrictEqual([r.leftOut.noVideo, r.leftOut.serverFailing], [1, 1]);
    assert.deepStrictEqual(r.top.map((a) => a.host), ['other.tv']);
    // Someone re-tests a kstv.us account after the failure and it plays: the server is back.
    const passedSince = acct({ url: 'http://kstv.us', tested_at: new Date(NOW - 60e3) });
    const back = top.rank([oldPass, failed, other, passedSince], { n: 5, spread: false, now: NOW });
    assert.strictEqual(back.leftOut.serverFailing, 0);
    // And a failure older than three days no longer holds.
    assert.strictEqual(top.rank([oldPass, failed], { n: 5, now: NOW + 4 * day }).leftOut.serverFailing, 0);
});

test('the list only shows accounts with a recent test that played something', () => {
    const day = 864e5;
    const list = [
        acct({ url: 'http://a.tv', tested_at: new Date(NOW - day) }),
        acct({ url: 'http://b.tv', tested_at: new Date(NOW - 20 * day) }),   // passed, but weeks ago
        acct({ url: 'http://c.tv', tested: null, passed: null }),            // never tested
        acct({ url: 'http://d.tv', tested_at: new Date(NOW - day), passed: 1 }),
    ];
    const r = top.rank(list, { n: 10, now: NOW, verifiedOnly: true });
    assert.deepStrictEqual(r.top.map((a) => a.host), ['a.tv', 'd.tv']);
    assert.strictEqual(r.leftOut.notVerified, 2);
    assert.ok(r.top.every((a) => a.verified));
    assert.ok(!('password' in r.top[0]) && !JSON.stringify(r.top).includes('"p"'), 'no login in the output');
});

test('the verifier tests would-be top accounts whose test is missing or old, and nobody it was told to skip', () => {
    const day = 864e5;
    const rows = [
        acct({ url: 'http://fresh.tv', tested_at: new Date(NOW - 3600e3) }),
        acct({ url: 'http://old.tv', tested_at: new Date(NOW - 10 * day) }),
        acct({ url: 'http://never.tv', tested: null, passed: null }),
        acct({ url: 'http://playing.tv', tested_at: new Date(NOW - 10 * day) }),
    ];
    const picked = verifier._test.candidates(rows, 5, new Set([rows[3].id]), NOW).map((a) => a.url);
    assert.deepStrictEqual(picked.sort(), ['http://never.tv', 'http://old.tv']);
});

test("the verifier retests a Bulk Add check that saved no start time, and only that kind", () => {
    const rows = [
        acct({ url: 'http://check.tv', origin: 'check', median_ms: null, tested_at: new Date(NOW - 3600e3) }),
        acct({ url: 'http://timed.tv', origin: 'check', tested_at: new Date(NOW - 3600e3) }),
        acct({ url: 'http://test.tv', origin: 'test', median_ms: null, tested_at: new Date(NOW - 3600e3) }),
    ];
    const picked = verifier._test.candidates(rows, 5, new Set(), NOW).map((a) => a.url);
    assert.deepStrictEqual(picked, ['http://check.tv']);
});

test('an Xtream account with no expiry date and status Active never expires; a portal without one is unknown', () => {
    const forever = top.signalsOf(acct({ exp_date: null }), NOW);
    assert.strictEqual(forever.time, 1);
    assert.strictEqual(top.signalsOf(acct({ exp_date: '', account_status: null }), NOW).time, null, 'never refreshed: unknown');
    assert.strictEqual(top.signalsOf(acct({ type: 'stalker', exp_date: null }), NOW).time, null);
    const r = top.rank([acct({ url: 'http://portal5458.com', exp_date: null })], { n: 1, now: NOW });
    assert.strictEqual(r.top[0].readings.noExpiry, true);
    assert.strictEqual(r.top[0].known, 100);
});

test("what the verifier keeps: plays and no-video, a refused login as a fail; not rate limits or full connections", async () => {
    const saved = [];
    const real = top.recordStreamTest;
    top.recordStreamTest = async (id, t) => { saved.push([id, t.passed, t.tested]); return true; };
    try {
        const r = verifier._test.record;
        assert.ok(await r(1, { stream: 'plays', streamPasses: 3, streamSamples: 5, streamResults: [{ name: 'A', status: 'passed', responseTime: 900 }] }));
        assert.ok(await r(2, { stream: 'notTested', streamReason: 'login rejected' }));
        assert.ok(await r(3, { stream: 'notTested', streamReason: 'account is Expired' }));
        assert.strictEqual(await r(4, { stream: 'noVideo', streamPasses: 0, streamSamples: 2, streamResults: [{ status: 'failed', error: 'Server returned 429 Too Many Requests' }, { status: 'failed', error: 'HTTP 429' }] }), false);
        assert.strictEqual(await r(5, { stream: 'notTested', streamReason: 'all connections in use' }), false);
        assert.strictEqual(await r(6, { stream: 'notTested', streamReason: 'account is Active' }), false);
        assert.deepStrictEqual(saved, [[1, 3, 5], [2, 0, 1], [3, 0, 1]]);
    } finally { top.recordStreamTest = real; }
});

test('the 4K probe counts for best picture only, and 4K outscores 1080p', () => {
    const s = top.summarizeTest([
        { status: 'passed', resolution: '1080p', responseTime: 1000 },
        { status: 'failed', error: 'HTTP 404' },
        { status: 'passed', resolution: '2160p', responseTime: 5000, uhd: true },
    ]);
    assert.deepStrictEqual(s, { passed: 1, tested: 2, bestHeight: 2160, medianMs: 1000 });
    const uhd = top.signalsOf(acct({ best_height: 2160 }), NOW).picture;
    const fhd = top.signalsOf(acct({ best_height: 1080 }), NOW).picture;
    assert.ok(uhd === 1 && fhd < uhd);
});

test('a 4K channel is picked when the account lists one, never an event or adult one', () => {
    const { pickUhdChannel } = require('../services/streamTest');
    const ch = [
        { channel_id: '1', name: 'ESPN HD', group_title: 'USA Sports' },
        { channel_id: '2', name: 'Sky Sport 4K', group_title: 'UK | UHD' },
        { channel_id: '3', name: 'FOX', group_title: 'US 4K' },
        { channel_id: '4', name: 'Lakers vs Celtics 4K', group_title: '4K Events' },
        { channel_id: '5', name: 'Hot 4K', group_title: 'Adult' },
    ];
    assert.strictEqual(pickUhdChannel(ch).channel_id, '3', 'US first');
    assert.strictEqual(pickUhdChannel(ch, [ch[2]]).channel_id, '2', 'not one already in the sample');
    assert.strictEqual(pickUhdChannel(ch.slice(0, 1)), null, 'none listed: no probe');
    assert.strictEqual(pickUhdChannel([ch[3], ch[4]]), null);
    assert.strictEqual(pickUhdChannel([{ channel_id: '9', name: 'Ch 2160', group_title: 'Misc' }]), null, 'a bare number is not 4K');
});

test('junk connection counts are unknown, not a huge advantage', () => {
    assert.strictEqual(top.signalsOf(acct({ max_connections: 234234 }), NOW).conns, null);
    assert.strictEqual(top.signalsOf(acct({ max_connections: 10 }), NOW).conns, 1);
    assert.strictEqual(top.signalsOf(acct({ max_connections: 1 }), NOW).conns, 0);
});

test('a test summary: best resolution and median start of the channels that played', () => {
    const s = top.summarizeTest([
        { status: 'passed', resolution: '720p', responseTime: 3000 },
        { status: 'passed', resolution: '1080p', responseTime: 1000 },
        { status: 'failed', resolution: '1080p', responseTime: 100 },
        { status: 'passed', resolution: 'unknown', responseTime: 2000 },
    ]);
    assert.deepStrictEqual(s, { passed: 3, tested: 4, bestHeight: 1080, medianMs: 2000 });
});

// --- stored tests (database) ---
const USER = 992200, OTHER = 992201, A = 992211, B = 992212;
let available = false;
const cleanup = async () => {
    await pg.query('DELETE FROM iptv_sources WHERE id = ANY($1)', [[A, B]]);
    await pg.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]]);
};
before(async () => {
    try { await pg.query('SELECT 1 FROM source_stream_tests LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED db tests: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'top-a', 'top-a@x.invalid', 'x'), ($2, 'top-b', 'top-b@x.invalid', 'x')`, [USER, OTHER]);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password, max_connections, server_country, exp_date)
        VALUES ($1, $3, 'a', 'xtream', 'http://kstv.us:8080', 'x1', 'p', 5, 'United States', $5),
               ($2, $4, 'b', 'xtream', 'http://tvmate.icu', 'x2', 'p', 2, 'Germany', $5)`, [A, B, USER, OTHER, inDays(3000)]);
});
after(async () => { if (available) await cleanup(); await pg.pool.end(); });

test('a test is kept, and an older one never overwrites a newer one', async (t) => {
    if (!available) return t.skip();
    const results = [{ status: 'passed', resolution: '1080p', responseTime: 1400, channelName: 'ESPN' }, { status: 'failed', error: 'HTTP 404' }];
    assert.ok(await top.recordStreamTest(A, { results, passed: 1, tested: 2 }));
    assert.strictEqual(await top.recordStreamTest(A, { results: [], passed: 0, tested: 5, testedAt: Date.now() - 864e5 }), false);
    const row = (await pg.query('SELECT passed, tested, best_height, median_ms, origin FROM source_stream_tests WHERE source_id = $1', [A])).rows[0];
    assert.deepStrictEqual(row, { passed: 1, tested: 2, best_height: 1080, median_ms: 1400, origin: 'test' });
});

test("an import keeps only the user's own accounts", async (t) => {
    if (!available) return t.skip();
    const r = await top.importTests(USER, {
        [A]: { passed: 5, tested: 5, testedAt: Date.now() + 1000, diagnostics: { results: [{ status: 'passed', resolution: '720p', responseTime: 900 }] } },
        [B]: { passed: 5, tested: 5, testedAt: Date.now() },
    });
    assert.deepStrictEqual(r, { saved: 1 });
    const rows = (await pg.query('SELECT source_id, passed, origin FROM source_stream_tests WHERE source_id = ANY($1) ORDER BY 1', [[A, B]])).rows;
    assert.deepStrictEqual(rows, [{ source_id: A, passed: 5, origin: 'browser' }]);
    const ranked = await top.topAccounts(USER, { n: 5 });
    assert.strictEqual(ranked.top.length, 1);
    assert.strictEqual(ranked.top[0].readings.bestHeight, 720);
});
