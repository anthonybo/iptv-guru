/**
 * Movies & TV fixes from the second 2026-11-26 review: no ffmpeg for a player
 * that already left, provider logins kept out of log text, rating pages that
 * reach unrated titles, one account's titles past the first 120 and only for
 * its owner, movie progress without a season, Home built from the movie and
 * TV-show rows, and the cached account scores. Runs against iptvguru_test.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const pg = require('../services/postgresService');
// The catalog rows here are made by hand: on a new database the background rebuild deletes them.
require('../services/vodCatalogService').ensureFresh = async () => {};
const ffmpegService = require('../services/ffmpegService');
const { redactUrl, redactText } = require('../utils/redactUrl');
const { catalogPage } = require('../routes/vod/catalogQuery');
const top = require('../services/topAccountsService');

const USER = 992640, OTHER = 992641, SRC = 992642, OTHER_SRC = 992643;
let available = false, server, base;
const cleanup = async () => {
    for (const id of [SRC, OTHER_SRC]) await pg.query(`DROP TABLE IF EXISTS iptv_channels_p_${id}`);
    await pg.query('DELETE FROM movie_streams WHERE source_id = ANY($1)', [[SRC, OTHER_SRC]]);
    await pg.query(`DELETE FROM movies WHERE title = 'Zz Two Copies 2640'`);
    await pg.query('DELETE FROM vod_catalog_movies WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM vod_progress WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM vod_home_cache WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM iptv_sources WHERE user_id = ANY($1)', [[USER, OTHER]]);
    await pg.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]]);
};

before(async () => {
    try { await pg.query('SELECT 1 FROM vod_home_cache LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'rv2', 'rv2@x.invalid', 'x'), ($2, 'rv2o', 'rv2o@x.invalid', 'x')`, [USER, OTHER]);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password) VALUES
        ($1, $3, 'mine', 'xtream', 'http://rv2a.tv', 'ra', 'p'), ($2, $4, 'theirs', 'xtream', 'http://rv2b.tv', 'rb', 'p')`, [SRC, OTHER_SRC, USER, OTHER]);
    for (const id of [SRC, OTHER_SRC]) await pg.ensureChannelsPartition(id);
    // 150 titles on one account, newest first by minute, two sharing a timestamp at a likely page edge.
    await pg.query(`INSERT INTO movie_streams (source_id, provider_stream_id, provider_name, added_at)
        SELECT $1, 'rv' || i, 'Account Film ' || i, timestamptz '2026-11-01' + make_interval(mins => CASE WHEN i = 31 THEN 30 ELSE i END)
          FROM generate_series(1, 150) i`, [SRC]);
    // Two titles with a newest copy and an old one far below the first page: one unmatched
    // (grouped by name), one matched to a movie (grouped by its id). 152 rows, 151 titles.
    await pg.query(`INSERT INTO movie_streams (source_id, provider_stream_id, provider_name, added_at)
        VALUES ($1, 'rv-old150', 'Account Film 150', timestamptz '2026-10-01')`, [SRC]);
    const mv = await pg.query(`INSERT INTO movies (title, year) VALUES ('Zz Two Copies 2640', 2020) RETURNING id`);
    await pg.query(`INSERT INTO movie_streams (source_id, provider_stream_id, provider_name, added_at, movie_id)
        VALUES ($1, 'rv-mnew', 'Zz Two Copies 2640 4K', timestamptz '2026-11-02', $2), ($1, 'rv-mold', 'Zz Two Copies 2640', timestamptz '2026-09-01', $2)`,
        [SRC, mv.rows[0].id]);
    // Catalog: 7 rated, 6 unrated.
    for (let i = 1; i <= 13; i++) {
        await pg.query(`INSERT INTO vod_catalog_movies (user_id, dedup_key, rep_stream_id, title, year, poster_url, rating, enriched, genres, source_count, max_added_at, source_ids)
            VALUES ($1, $2, $3, $4, 2020, 'http://p/x.jpg', $5, false, '{}', 1, now(), ARRAY[$6]::int[])`,
            [USER, `rv2:${String(i).padStart(2, '0')}`, 994000 + i, `Rated ${i}`, i <= 7 ? 5 + i / 10 : null, SRC]);
    }
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: USER }; next(); });
    app.use('/api/vod', require('../routes/vod/browseMovies'));
    app.use('/api/vod', require('../routes/vod/home'));
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}/api/vod`;
});
after(async () => { server?.close(); if (available) await cleanup(); await pg.pool.end(); });

test('no ffmpeg is started for a player that left while the stream was being probed', () => {
    const { _handleTransmuxResponse } = require('../routes/vodStream');
    const real = ffmpegService.spawnPipeline;
    let spawned = 0;
    ffmpegService.spawnPipeline = () => { spawned += 1; throw new Error('should not spawn'); };
    try {
        const req = { destroyed: true, on() {} };
        const res = { destroyed: true, writableEnded: false, on() {}, status() { return this; }, setHeader() {} };
        _handleTransmuxResponse(req, res, 'http://h.tv/movie/u/p/1.mkv', {}, 'copy', {});
        assert.strictEqual(spawned, 0);
    } finally { ffmpegService.spawnPipeline = real; }
});

test('provider logins are kept out of log text', () => {
    assert.strictEqual(redactUrl('http://host.tv:8080/movie/USERX/PASSX/123.mp4'), 'http://host.tv:8080/movie/***/***/123.mp4');
    assert.strictEqual(redactUrl('http://h.tv/get.php?username=U&password=P&type=m3u'), 'http://h.tv/get.php?username=***&password=***&type=m3u');
    assert.strictEqual(redactUrl('http://u:p@h.tv/live/a/b/1.ts'), 'http://***@h.tv/live/***/***/1.ts');
    assert.ok(!/U1|P1/.test(redactText('Error opening input http://h.tv/series/U1/P1/9.mkv: 403 Forbidden')));
});

test('rating pages carry on into the unrated titles instead of stopping at the last rated one', async (t) => {
    if (!available) return t.skip();
    const seen = [];
    let cursor;
    for (let i = 0; i < 10; i++) {
        const p = await catalogPage('movie', USER, { sort: 'rating', pageSize: 5, all: '1', cursor });
        seen.push(...p.items.map((x) => x.title));
        if (!p.hasMore) break;
        assert.ok(p.nextCursor, 'a next page has a cursor');
        cursor = p.nextCursor;
    }
    assert.strictEqual(seen.length, 13);
    assert.strictEqual(new Set(seen).size, 13);
    assert.deepStrictEqual(seen.slice(0, 7), ['Rated 7', 'Rated 6', 'Rated 5', 'Rated 4', 'Rated 3', 'Rated 2', 'Rated 1']);
});

test("one account's titles page past the first 120, without gaps or repeats", async (t) => {
    if (!available) return t.skip();
    const seen = [];
    let cursor = null;
    for (let i = 0; i < 20; i++) {
        const q = new URLSearchParams({ sourceId: String(SRC), sort: 'recent', pageSize: '30' });
        if (cursor) q.set('cursor', cursor);
        const d = await (await fetch(`${base}/movies?${q}`)).json();
        seen.push(...d.movies.map((x) => x.title));
        if (!d.hasMore) break;
        cursor = d.nextCursor;
    }
    assert.strictEqual(new Set(seen).size, 151, `got ${new Set(seen).size} distinct of 151`);
    assert.strictEqual(seen.length, 151, 'a title with an older copy is not listed again further down');
});

test("one account's titles by rating carry on past the last rated one (all unrated here)", async (t) => {
    if (!available) return t.skip();
    const seen = [];
    let cursor = null;
    for (let i = 0; i < 10; i++) {
        const q = new URLSearchParams({ sourceId: String(SRC), sort: 'rating', pageSize: '60' });
        if (cursor) q.set('cursor', cursor);
        const r = await fetch(`${base}/movies?${q}`);
        assert.strictEqual(r.status, 200, `page ${i + 1} answered ${r.status}`);
        const d = await r.json();
        seen.push(...d.movies.map((x) => x.title));
        if (!d.hasMore) break;
        cursor = d.nextCursor;
    }
    assert.strictEqual(new Set(seen).size, 151);
});

test("another user's account can't be browsed", async (t) => {
    if (!available) return t.skip();
    const r = await fetch(`${base}/movies?sourceId=${OTHER_SRC}&sort=recent`);
    assert.strictEqual(r.status, 404);
    const r2 = await fetch(`${base}/movies?sourceId=${OTHER_SRC}&sort=title`);
    assert.strictEqual(r2.status, 404);
});

test('movie progress keeps no season or episode', async (t) => {
    if (!available) return t.skip();
    await fetch(`${base}/progress`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId: 'm:994999', position: 600, duration: 6000, season: null, episode: null }) }); // null, as the page sends them for a movie
    const r = await pg.query(`SELECT season, episode FROM vod_progress WHERE user_id = $1 AND item_id = 'm:994999'`, [USER]);
    assert.deepStrictEqual(r.rows[0], { season: null, episode: null });
});

test('Home is the movie and TV-show rows together, named for their kind, without querying them again', async (t) => {
    if (!available) return t.skip();
    const movie = await (await fetch(`${base}/home?kind=movie`)).json();
    const real = pg.query;
    let catalogReads = 0;
    // Row queries only (My List joins the catalog too, for titles with no match yet).
    pg.query = (sql, ...rest) => { if (/FROM vod_catalog_\w+ c\b/.test(sql)) catalogReads += 1; return real.call(pg, sql, ...rest); };
    try {
        await (await fetch(`${base}/home?kind=series`)).json(); // built once for itself
        const before = catalogReads;
        const all = await (await fetch(`${base}/home?kind=all`)).json();
        assert.strictEqual(catalogReads, before, 'Home ran no catalog queries of its own');
        // Home copies the movie and TV rows, so it is as old as the older of them, not built just now.
        const at = Object.fromEntries((await real.call(pg, 'SELECT kind, built_at FROM vod_home_cache WHERE user_id = $1', [USER])).rows.map((r) => [r.kind, +r.built_at]));
        assert.ok(at.all <= Math.min(at.movie, at.series), `Home stamped ${at.all}, rows built ${at.movie} / ${at.series}`);
        const newMovies = all.rows.find((r) => r.key === 'new-movie');
        assert.strictEqual(newMovies.title, 'New movies on your accounts');
        assert.strictEqual(all.rows.filter((r) => r.key.endsWith('-movie') || r.key.includes('-movie-')).length, movie.rows.length);
    } finally { pg.query = real; }
});

test('account scores for the sources map are reused for a minute', async () => {
    const real = top.loadAccounts;
    let calls = 0;
    // loadAccountsCached calls the module's own loadAccounts: count by wrapping the query it runs.
    const realQuery = pg.query;
    pg.query = (sql, ...rest) => { if (/server_fault/.test(sql)) calls += 1; return realQuery.call(pg, sql, ...rest); };
    try {
        await top.loadAccountsCached(USER);
        await top.loadAccountsCached(USER);
        assert.strictEqual(calls, 1);
        await top.loadAccountsCached(USER, 0);
        assert.strictEqual(calls, 2, 'older than allowed: loaded again');
    } finally { pg.query = realQuery; top.loadAccounts = real; }
});
