/**
 * Movies & TV (2026-11-25): only titles that play, the home rows, Continue
 * Watching and My List. routes/vod/catalogQuery.js, routes/vod/home.js,
 * services/vodPlayable.js. Runs against iptvguru_test (skipped without it).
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
const playable = require('../services/vodPlayable');
const { catalogPage } = require('../routes/vod/catalogQuery');

const USER = 992600, NEW_USER = 992610, WORKS = 992601, FAILS = 992602, UNTESTED = 992603;
let available = false, server, base;
const cleanup = async () => {
    await pg.query('DELETE FROM vod_catalog_movies WHERE user_id = ANY($1)', [[USER, NEW_USER]]);
    await pg.query('DELETE FROM vod_service_titles WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM iptv_sources WHERE user_id = ANY($1)', [[USER, NEW_USER]]);
    await pg.query('DELETE FROM users WHERE id = ANY($1)', [[USER, NEW_USER]]);
};
const title = (key, name, ids, over = {}) => ({ key, name, ids, added: over.added || '2026-11-20', count: over.count || ids.length, year: over.year || 2024 });

before(async () => {
    try { await pg.query('SELECT 1 FROM vod_progress LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'vodhome', 'vodhome@x.invalid', 'x'), ($2, 'vodnew', 'vodnew@x.invalid', 'x')`, [USER, NEW_USER]);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password) VALUES
        ($1, $4, 'works', 'xtream', 'http://w.tv', 'a', 'p'), ($2, $4, 'fails', 'xtream', 'http://f.tv', 'b', 'p'), ($3, $4, 'untested', 'xtream', 'http://u.tv', 'c', 'p')`,
        [WORKS, FAILS, UNTESTED, USER]);
    await pg.query(`INSERT INTO source_stream_tests (source_id, passed, tested) VALUES ($1, 3, 4), ($2, 0, 4)`, [WORKS, FAILS]);
    const rows = [
        title('pn:alpha', 'Alpha Batman', [WORKS], { added: '2026-11-21' }),
        title('pn:beta', 'Beta Batman', [FAILS], { added: '2026-11-22' }),          // only on a failing account
        title('pn:gamma', 'Gamma', [WORKS, FAILS, UNTESTED], { added: '2026-11-19' }),
        title('pn:delta', 'Delta', [UNTESTED], { added: '2026-11-23' }),            // only untested: held back too
        title('pn:begins', 'Batman Begins', [WORKS], { added: '2026-11-01' }),       // oldest, but starts with the search
    ];
    let i = 1;
    for (const t of rows) {
        await pg.query(`INSERT INTO vod_catalog_movies (user_id, dedup_key, rep_stream_id, title, year, poster_url, enriched, genres, source_count, max_added_at, source_ids)
            VALUES ($1, $2, $3, $4, $5, 'http://p/x.jpg', false, ARRAY['Action'], $6, $7, $8)`, [USER, t.key, 990000 + i++, t.name, t.year, t.count, t.added, t.ids]);
    }
    await pg.query(`INSERT INTO vod_catalog_movies (user_id, dedup_key, rep_stream_id, title, poster_url, enriched, genres, source_count, source_ids)
        VALUES ($1, 'pn:fresh', 990100, 'Fresh install', 'http://p/x.jpg', false, '{}', 1, ARRAY[$2]::int[])`, [NEW_USER, FAILS]);
    await pg.query(`INSERT INTO vod_service_titles (user_id, kind, service, dedup_key) VALUES ($1, 'movie', 'Netflix', 'pn:gamma')`, [USER]);

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: USER }; next(); });
    app.use('/api/vod', require('../routes/vod/home'));
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}/api/vod`;
});
after(async () => { server?.close(); if (available) await cleanup(); await pg.pool.end(); });

const titles = (p) => p.items.map((t) => t.title);

test('browse shows only titles with a copy on an account that played recently; all=1 shows everything', async (t) => {
    if (!available) return t.skip();
    playable.forget(USER);
    const p = await catalogPage('movie', USER, {});
    assert.deepStrictEqual(titles(p), ['Alpha Batman', 'Gamma', 'Batman Begins'], 'newest first, Beta (failing) and Delta (untested) held back');
    assert.strictEqual(p.items.find((x) => x.title === 'Gamma').working, 1, 'working copies counts only accounts that play');
    const all = await catalogPage('movie', USER, { all: '1' });
    assert.deepStrictEqual(titles(all), ['Delta', 'Beta Batman', 'Alpha Batman', 'Gamma', 'Batman Begins']);
});

test('a search says how many matches it held back', async (t) => {
    if (!available) return t.skip();
    const p = await catalogPage('movie', USER, { search: 'batman' });
    assert.deepStrictEqual(titles(p), ['Batman Begins', 'Alpha Batman'], 'best match: a title starting with the search comes first');
    assert.strictEqual(p.hidden, 1);
});

test('the service filter keeps titles from that service only', async (t) => {
    if (!available) return t.skip();
    assert.deepStrictEqual(titles(await catalogPage('movie', USER, { service: 'Netflix' })), ['Gamma']);
});

test('a user with no passing stream test at all sees everything, not an empty page', async (t) => {
    if (!available) return t.skip();
    const p = await catalogPage('movie', NEW_USER, {});
    assert.deepStrictEqual(titles(p), ['Fresh install']);
    assert.strictEqual(p.filtered, false);
});

test('Continue Watching: progress is saved, shown, resumed, and leaves when nearly finished', async (t) => {
    if (!available) return t.skip();
    const post = (b) => fetch(`${base}/progress`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
    assert.strictEqual((await fetch(`${base}/progress`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"itemId":"nope"}' })).status, 400);
    await post({ itemId: 's:77', episodeId: 'e9', season: 2, episode: 4, position: 1860, duration: 3480, title: 'Euphoria · S2 E4' });
    let home = await (await fetch(`${base}/home?kind=all`)).json();
    assert.strictEqual(home.continue[0].id, 's:77');
    assert.strictEqual(home.continue[0].position_s, 1860);
    const resume = await (await fetch(`${base}/progress/s:77`)).json();
    assert.strictEqual(resume.progress.episode, 4);
    const done = await post({ itemId: 's:77', position: 3300, duration: 3480 }); // 3 min left
    assert.strictEqual(done.finished, true);
    home = await (await fetch(`${base}/home?kind=all`)).json();
    assert.ok(!home.continue.some((x) => x.id === 's:77'));
    await fetch(`${base}/progress/s:77`, { method: 'DELETE' });
});

test('My List adds and removes', async (t) => {
    if (!available) return t.skip();
    assert.strictEqual((await fetch(`${base}/list/m:1`, { method: 'PUT' })).status, 200);
    assert.deepStrictEqual((await (await fetch(`${base}/list`)).json()).list.map((x) => x.id), ['m:1']);
    await fetch(`${base}/list/m:1`, { method: 'DELETE' });
    assert.deepStrictEqual((await (await fetch(`${base}/list`)).json()).list, []);
});

test('an exact title wins a search, with or without "The"', async (t) => {
    if (!available) return t.skip();
    await pg.query(`INSERT INTO vod_catalog_movies (user_id, dedup_key, rep_stream_id, title, poster_url, enriched, genres, source_count, max_added_at, source_ids)
        VALUES ($1, 'pn:the-batman', 990200, 'The Batman', 'http://p/x.jpg', false, '{}', 1, '2026-10-01', ARRAY[$2]::int[])`, [USER, WORKS]);
    try {
        const p = await catalogPage('movie', USER, { search: 'batman' });
        assert.deepStrictEqual(titles(p).slice(0, 2), ['The Batman', 'Batman Begins']);
    } finally {
        await pg.query(`DELETE FROM vod_catalog_movies WHERE dedup_key = 'pn:the-batman' AND user_id = $1`, [USER]);
    }
});

test('search pages by offset in best-match order', async (t) => {
    if (!available) return t.skip();
    const first = await catalogPage('movie', USER, { search: 'batman', pageSize: 5, all: '1' });
    assert.strictEqual(first.items[0].title, 'Batman Begins');
    const one = await catalogPage('movie', USER, { search: 'batman', pageSize: 5, all: '1' });
    assert.deepStrictEqual(titles(one), titles(first), 'same order every time');
    // pageSize is at least 5, so page through a search that matches 3 with all=1: one page, no cursor.
    assert.strictEqual(first.hasMore, false);
    assert.strictEqual(first.items.length, 3);
});
