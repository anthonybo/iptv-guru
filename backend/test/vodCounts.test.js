/**
 * Movie and show counts for accounts without a stored catalog (2026-11-25):
 * services/vodCounts, and contentStats keeping those counts. A local HTTP
 * server stands in for the provider; database parts run against iptvguru_test
 * (skipped without it).
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const pg = require('../services/postgresService');
const vodCounts = require('../services/vodCounts');
const contentStats = require('../services/contentStats');

// --- a fake provider ---
const MOVIES = Array.from({ length: 2500 }, (_, i) => ({ stream_id: i + 1, name: i < 3 ? `Film ${i} 4K` : `Film ${i}`, category_id: i < 10 ? '9' : '1' }));
const SERIES = [{ series_id: 1, name: 'The Bear', category_id: '1' }, { series_id: 2, name: 'Planet Earth UHD', category_id: '1' }, { name: 'no id, not a title' }];
let server, base, slow = false;
const answers = {
    get_vod_categories: [{ category_id: '9', category_name: '4K MOVIES' }, { category_id: '1', category_name: 'Action' }],
    get_vod_streams: MOVIES,
    get_series_categories: [{ category_id: '1', category_name: 'Drama' }],
    get_series: SERIES,
};
before(async () => {
    server = http.createServer((req, res) => {
        const q = new URL(req.url, 'http://x').searchParams;
        if (q.get('username') === 'object') { res.end('{"user_info":{"auth":0}}'); return; }
        const body = JSON.stringify(answers[q.get('action')] ?? []);
        if (!slow) { res.end(body); return; }
        res.write(body.slice(0, 100)); // then hang until the client gives up
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const acct = (over = {}) => ({ id: 1, url: `${base}/`, username: 'u', password: 'p', ...over });

test('counts every title in a list without keeping it; 4K by title or by a 4K category', async () => {
    const m = await vodCounts.countList(acct(), 'get_vod_streams', 'stream_id', new Set(['9']));
    assert.deepStrictEqual(m, { n: 2500, uhd: 10 }); // 3 by title, all within the 10 in the 4K category
    const t = await vodCounts.countList(acct(), 'get_series', 'series_id', new Set());
    assert.deepStrictEqual(t, { n: 2, uhd: 1 }, 'an entry without an id is not a title');
});

test('a panel that answers an object instead of a list is an error, not 0 titles', async () => {
    await assert.rejects(vodCounts.countList(acct({ username: 'object' }), 'get_vod_streams', 'stream_id', new Set()), /did not return a list/);
});

test("the user's own work aborts a count in progress", async () => {
    slow = true;
    try {
        const ac = new AbortController();
        const p = vodCounts.countList(acct(), 'get_vod_streams', 'stream_id', new Set(), ac.signal);
        setTimeout(() => ac.abort(), 50);
        await assert.rejects(p, (e) => e.name === 'AbortError');
    } finally { slow = false; }
});

// --- database: storing counts, the order, and contentStats keeping them ---
const USER = 992500, A = 992501, STORED = 992502, DEAD = 992503, SHOWS_ONLY = 992504;
let available = false;
const cleanup = async () => {
    for (const id of [A, STORED, DEAD, SHOWS_ONLY]) await pg.query(`DROP TABLE IF EXISTS iptv_channels_p_${id}`);
    await pg.query('DELETE FROM movie_streams WHERE source_id = ANY($1)', [[A, STORED, DEAD, SHOWS_ONLY]]);
    await pg.query('DELETE FROM series_sources WHERE source_id = ANY($1)', [[A, STORED, DEAD, SHOWS_ONLY]]);
    await pg.query('DELETE FROM iptv_sources WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};
before(async () => {
    try { await pg.query('SELECT vod_counted_at FROM source_content_stats LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'vodc', 'vodc@x.invalid', 'x')`, [USER]);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password, last_refresh_status) VALUES
        ($1, $4, 'a', 'xtream', $5, 'u1', 'p', 'success'), ($2, $4, 'stored', 'xtream', $5, 'u2', 'p', 'success'),
        ($3, $4, 'dead', 'xtream', $5, 'u3', 'p', 'error'), ($6, $4, 'shows only', 'xtream', $5, 'u4', 'p', 'success')`, [A, STORED, DEAD, USER, base, SHOWS_ONLY]);
    await pg.query(`INSERT INTO movie_streams (source_id, provider_stream_id, provider_name) VALUES ($1, '1', 'Dune')`, [STORED]);
    await pg.query(`INSERT INTO series_sources (source_id, provider_series_id, provider_name) VALUES ($1, '1', 'The Bear'), ($2, '1', 'The Bear'), ($2, '2', 'Fargo')`, [STORED, SHOWS_ONLY]);
    for (const id of [A, STORED, DEAD, SHOWS_ONLY]) await pg.ensureChannelsPartition(id);
});
after(async () => { if (available) await cleanup(); await pg.pool.end(); });

test('counts a working account with no stored catalog, skips stored and failing ones, and contentStats keeps the counts', async (t) => {
    if (!available) return t.skip();
    const got = await vodCounts.countFor(acct({ id: A }));
    assert.deepStrictEqual(got, { movies: 2500, series: 2, uhdMovies: 10, uhdSeries: 1 });
    // A new row is the movie count's, not the channel count's: contentStats must still count its channels.
    const fresh = (await pg.query(`SELECT computed_at < now() - interval '7 days' AS due FROM source_content_stats WHERE source_id = $1`, [A])).rows[0];
    assert.strictEqual(fresh.due, true, 'channels still due to be counted');

    // Counted (A), both kinds stored (STORED) and failing (DEAD) are passed over; the shows-only account is next.
    assert.strictEqual((await vodCounts.nextAccount({ userId: USER }))?.id, SHOWS_ONLY);

    // The background content count sees no stored catalog (0 movies, 0 shows) and must not overwrite the counts.
    await contentStats.computeFor(A);
    const row = (await pg.query('SELECT movies, series, uhd_movies, uhd_series FROM source_content_stats WHERE source_id = $1', [A])).rows[0];
    assert.deepStrictEqual(row, { movies: 2500, series: 2, uhd_movies: 10, uhd_series: 1 });
    const known = (await contentStats.forUser(USER)).find((r) => r.id === A);
    assert.strictEqual(known.movies_known, true);
    assert.strictEqual(known.series_known, true);
});

test('an account with its shows stored but not its movies still gets its movies counted, and keeps them', async (t) => {
    if (!available) return t.skip();
    await contentStats.computeFor(SHOWS_ONLY); // stored: 0 movies, 2 shows
    let row = (await contentStats.forUser(USER)).find((r) => r.id === SHOWS_ONLY);
    assert.strictEqual(row.movies_known, false, 'a 0 from a missing movie download is not a real 0');
    assert.strictEqual(row.series_known, true);
    assert.strictEqual((await vodCounts.nextAccount({ userId: USER }))?.id, SHOWS_ONLY);

    await vodCounts.countFor(acct({ id: SHOWS_ONLY }));
    await contentStats.computeFor(SHOWS_ONLY); // must keep the counted movies, and may take the stored shows
    row = (await pg.query('SELECT movies, series, uhd_movies FROM source_content_stats WHERE source_id = $1', [SHOWS_ONLY])).rows[0];
    assert.deepStrictEqual(row, { movies: 2500, series: 2, uhd_movies: 10 });
    assert.strictEqual((await contentStats.forUser(USER)).find((r) => r.id === SHOWS_ONLY).movies_known, true);
});

// --- order: one account per server before a second on any (2026-11-25) ---
const SPREAD_USER = 992510, X1 = 992511, X2 = 992512, Y1 = 992513;
const spreadCleanup = async () => {
    await pg.query('DELETE FROM iptv_sources WHERE user_id = $1', [SPREAD_USER]);
    await pg.query('DELETE FROM users WHERE id = $1', [SPREAD_USER]);
};
test('spreads counts across servers: a server with nothing counted comes before a second account on another', async (t) => {
    if (!available) return t.skip();
    await spreadCleanup();
    try {
        await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'spread', 'spread@x.invalid', 'x')`, [SPREAD_USER]);
        await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password, last_refresh_status) VALUES
            ($1, $4, 'x1', 'xtream', 'http://x.tv:8080', 'a', 'p', 'success'), ($2, $4, 'x2', 'xtream', 'http://X.tv:8080/', 'b', 'p', 'success'),
            ($3, $4, 'y1', 'xtream', 'http://y.tv', 'c', 'p', 'success')`, [X1, X2, Y1, SPREAD_USER]);
        assert.strictEqual((await vodCounts.nextAccount({ userId: SPREAD_USER })).id, X1, 'nothing counted anywhere: lowest id');
        await pg.query(`INSERT INTO source_content_stats (source_id, movies, vod_counted_at) VALUES ($1, 500, now())`, [X1]);
        assert.strictEqual((await vodCounts.nextAccount({ userId: SPREAD_USER })).id, Y1, 'x.tv already has a count; y.tv has none');
        await pg.query(`INSERT INTO source_content_stats (source_id, movies, vod_counted_at) VALUES ($1, 50, now())`, [Y1]);
        assert.strictEqual((await vodCounts.nextAccount({ userId: SPREAD_USER })).id, X2, 'then the rest');
    } finally {
        await spreadCleanup();
    }
});
