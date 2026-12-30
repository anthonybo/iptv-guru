/**
 * The Channels page with "Source: All" (2026-11-23). Sorting all of a user's
 * channels by name opened every account's partition (378) and timed out after
 * 30 s on a swapping laptop; the route then answered "404 Session not found"
 * and the app cleared a session that was fine.
 *
 *  - an unfiltered page comes from iptv_channels_search, in name order
 *  - category counts come from iptv_source_categories (migration 075)
 *  - a database failure is a 503 with the reason, not a 404
 * Runs against iptvguru_test (skipped without it).
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const express = require('express');
const pg = require('../services/postgresService');
const iptvDb = require('../services/iptvDatabase');

const USER = 991100;
const A = 991101;
const B = 991102;
const ids = [A, B];

let available = false;
const cleanup = async () => {
    for (const id of ids) await pg.query(`DROP TABLE IF EXISTS iptv_channels_p_${id}`);
    await pg.query('DELETE FROM iptv_channels_search WHERE source_id = ANY($1)', [ids]);
    await pg.query('DELETE FROM channel_search_pending WHERE source_id = ANY($1)', [ids]);
    await pg.query('DELETE FROM iptv_sources WHERE id = ANY($1)', [ids]);
    await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};
before(async () => {
    try { await pg.query('SELECT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'page-test', 'page-test@x.invalid', 'x')`, [USER]);
    for (const [id, name] of [[A, 'Account A'], [B, 'Account B']]) {
        await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, channel_count) VALUES ($1, $2, $3, 'xtream', $4, 3)`,
            [id, USER, name, `http://x.invalid/${id}`]);
        await pg.ensureChannelsPartition(id);
    }
    // Interleaved names across the two accounts, so name order mixes them.
    const rows = [[A, 'a1', 'Alpha', 'News'], [B, 'b1', 'Bravo', 'Sports'], [A, 'a2', 'Charlie', 'News'],
        [B, 'b2', 'Delta', 'Sports'], [A, 'a3', 'Echo', 'Kids'], [B, 'b3', 'Foxtrot', 'Kids']];
    for (const [src, cid, name, cat] of rows) {
        await pg.query(`INSERT INTO iptv_channels (channel_id, source_id, name, stream_url, group_title, category, source_type)
                        VALUES ($1, $2, $3, 'http://x.invalid/s', $4, $4, 'xtream')`, [cid, src, name, cat]);
        await pg.query(`INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, stream_url, group_title)
                        VALUES ($1, $2, $3, $4, 'http://x.invalid/s', $5)`, [src, cid, USER, name, cat]);
    }
});
after(async () => {
    if (available) await cleanup();
    await pg.pool.end();
    // routes/channels loads utils/session, which opens a Redis connection.
    await require('../services/redisService').close().catch(() => {});
});
const it = (name, fn) => test(name, async (t) => { if (!available) return t.skip('no iptvguru_test database'); await fn(t); });

it('"Source: All" pages come from the search table, by name, with each channel\'s account', async () => {
    const p1 = await pg.getChannelsForSession('no-such-session', { userId: USER, page: 1, limit: 4 });
    assert.deepStrictEqual(p1.channels.map((c) => c.name), ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    assert.deepStrictEqual(p1.channels.map((c) => c.sourceName), ['Account A', 'Account B', 'Account A', 'Account B']);
    assert.strictEqual(p1.channels[1].id, 'b1');
    assert.strictEqual(p1.pagination.total, 6); // the accounts' channel counts
    const p2 = await pg.getChannelsForSession('no-such-session', { userId: USER, page: 2, limit: 4 });
    assert.deepStrictEqual(p2.channels.map((c) => c.name), ['Echo', 'Foxtrot']);

    // Proof it read the search table: a row only there shows up.
    await pg.query(`INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, stream_url) VALUES ($1, 'only-search', $2, 'Aardvark', 'x')`, [A, USER]);
    try {
        const p = await pg.getChannelsForSession('no-such-session', { userId: USER, page: 1, limit: 1 });
        assert.strictEqual(p.channels[0].name, 'Aardvark');
    } finally {
        await pg.query(`DELETE FROM iptv_channels_search WHERE channel_id = 'only-search'`);
    }
});

it('a search over all accounts uses the search table, and % or _ in it match only themselves', async () => {
    const r = await pg.getChannelsForSession('no-such-session', { userId: USER, search: 'RAV', page: 1, limit: 10 });
    assert.deepStrictEqual(r.channels.map((c) => [c.name, c.sourceName]), [['Bravo', 'Account B']]);
    await pg.query(`INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, stream_url) VALUES ($1, 'only-search', $2, 'Ravioli 100%', 'x')`, [A, USER]);
    try {
        const both = await pg.getChannelsForSession('no-such-session', { userId: USER, search: 'rav', page: 1, limit: 10 });
        assert.deepStrictEqual(both.channels.map((c) => c.name).sort(), ['Bravo', 'Ravioli 100%']);
        const pct = await pg.getChannelsForSession('no-such-session', { userId: USER, search: '0%', page: 1, limit: 10 });
        assert.deepStrictEqual(pct.channels.map((c) => c.name), ['Ravioli 100%']);
        const none = await pg.getChannelsForSession('no-such-session', { userId: USER, search: 'a_p', page: 1, limit: 10 });
        assert.deepStrictEqual(none.channels, []); // _ is not "any letter"
    } finally {
        await pg.query(`DELETE FROM iptv_channels_search WHERE channel_id = 'only-search'`);
    }
});

it('a query given up on is stopped in Postgres, not just abandoned', async () => {
    await assert.rejects(pg.queryWithTimeout('SELECT pg_sleep(5)', [], 200), (e) => e.code === '57014');
});

it('one account, a category or a search still reads the channels themselves', async () => {
    const one = await pg.getChannelsForSession('no-such-session', { userId: USER, sourceId: B, page: 1, limit: 10 });
    assert.deepStrictEqual(one.channels.map((c) => c.name), ['Bravo', 'Delta', 'Foxtrot']);
    const kids = await pg.getChannelsForSession('no-such-session', { userId: USER, categoryId: 'Kids', page: 1, limit: 10 });
    assert.deepStrictEqual(kids.channels.map((c) => c.name), ['Echo', 'Foxtrot']);
});

it('categories come from the per-account counts, which the search rebuild keeps current', async () => {
    const searchSync = require('../services/channelSearchSync');
    await pg.transaction((client) => pg.recountSourceCategories(client, ids));
    const first = await iptvDb.getCategoriesForSession('no-such-session', null, USER);
    assert.deepStrictEqual(first.map((c) => [c.name, c.channelCount]), [['Kids', 2], ['News', 2], ['Sports', 2]]);
    const oneAccount = await iptvDb.getCategoriesForSession('no-such-session', B, USER);
    assert.deepStrictEqual(oneAccount.map((c) => [c.name, c.channelCount]), [['Kids', 1], ['Sports', 2]]);

    // A save queues the account; the rebuild recounts it.
    await pg.query(`INSERT INTO iptv_channels (channel_id, source_id, name, stream_url, group_title, category, source_type)
                    VALUES ('a4', $1, 'Golf', 'x', 'Movies', 'Movies', 'xtream')`, [A]);
    await pg.query('INSERT INTO channel_search_pending (source_id) VALUES ($1) ON CONFLICT (source_id) DO UPDATE SET queued_at = now()', [A]);
    await searchSync.runNow();
    const after = await iptvDb.getCategoriesForSession('no-such-session', null, USER);
    assert.deepStrictEqual(after.map((c) => [c.name, c.channelCount]), [['Kids', 2], ['Movies', 1], ['News', 2], ['Sports', 2]]);
});

it('a database failure answers 503 with the reason, not "404 session not found"', async () => {
    const svc = require('../services/iptvDatabase');
    const timeout = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
    const realCh = svc.getChannelsForSession;
    const realCat = svc.getCategoriesForSession;
    svc.getChannelsForSession = async () => { throw timeout; };
    svc.getCategoriesForSession = async () => { throw timeout; };
    const app = express();
    app.use('/api/channels', require('../routes/channels'));
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const get = (path) => new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${server.address().port}${path}`, (res) => {
            let body = '';
            res.on('data', (d) => { body += d; });
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
        }).on('error', reject);
    });
    try {
        const ch = await get('/api/channels/session_x?page=1&limit=200');
        assert.strictEqual(ch.status, 503);
        assert.strictEqual(ch.body.code, 'CHANNELS_DB_ERROR');
        assert.match(ch.body.message, /took too long/);
        const cat = await get('/api/channels/session_x/categories');
        assert.strictEqual(cat.status, 503);
    } finally {
        svc.getChannelsForSession = realCh;
        svc.getCategoriesForSession = realCat;
        server.close();
    }
});
