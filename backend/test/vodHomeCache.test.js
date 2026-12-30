/**
 * Movies & TV home (2026-11-26): the Cop shows row (services/vodCollections.js)
 * and the saved build of the rows (vod_home_cache, routes/vod/home.js) that
 * makes the page open at once after a restart. Runs against iptvguru_test.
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
const { catalogPage } = require('../routes/vod/catalogQuery');

const USER = 992620, WORKS = 992621;
let available = false, server, base;
const cleanup = async () => {
    await pg.query('DELETE FROM vod_home_cache WHERE user_id = $1', [USER]).catch(() => {});
    await pg.query('DELETE FROM vod_catalog_series WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM iptv_sources WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};
const SHOWS = [
    ['cop:livepd', 'Live PD', ['Crime', 'Documentary', 'Reality-TV'], 9],
    ['cop:cops', 'EN - Cops (1989)', [], 8],                        // provider prefix and year, no genres
    ['cop:border', 'Border Security: America’s Front Line', ['Reality-TV'], 7], // curly apostrophe
    ['cop:troopers', 'Alaska State Troopers', ['Documentary', 'Western'], 6],
    ['cop:hp-doc', 'Highway Patrol', ['Crime', 'Documentary', 'Reality'], 5],
    ['not:hp-drama', 'Highway Patrol', ['Action', 'Crime', 'Drama'], 4], // the 1955 drama of the same name
    ['not:paw', 'PAW Patrol', ['Animation', 'Family'], 30],             // "patrol", but a cartoon
    ['not:doom', 'Doom Patrol', ['Action', 'Comedy'], 20],
];

before(async () => {
    try { await pg.query('SELECT 1 FROM vod_home_cache LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'vodcops', 'vodcops@x.invalid', 'x')`, [USER]);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password) VALUES ($1, $2, 'works', 'xtream', 'http://cw.tv', 'cw', 'p')`, [WORKS, USER]);
    await pg.query(`INSERT INTO source_stream_tests (source_id, passed, tested) VALUES ($1, 3, 4)`, [WORKS]);
    let i = 1;
    for (const [key, name, genres, count] of SHOWS) {
        await pg.query(`INSERT INTO vod_catalog_series (user_id, dedup_key, rep_stream_id, title, year, poster_url, enriched, genres, source_count, max_added_at, source_ids)
            VALUES ($1, $2, $3, $4, 2020, 'http://p/x.jpg', false, $5, $6, now(), ARRAY[$7]::int[])`, [USER, key, 991000 + i++, name, genres, count, WORKS]);
    }
    const app = express();
    app.use((req, _res, next) => { req.user = { id: USER }; next(); });
    app.use('/api/vod', require('../routes/vod/home'));
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}/api/vod`;
});
after(async () => { server?.close(); if (available) await cleanup(); await pg.pool.end(); });

test('Cop shows: listed titles however the provider writes them, not cartoons or dramas that share a word or a name', async (t) => {
    if (!available) return t.skip();
    const p = await catalogPage('series', USER, { collection: 'cops', sort: 'popular' });
    assert.deepStrictEqual(p.items.map((x) => x.title), ['Live PD', 'EN - Cops (1989)', 'Border Security: America’s Front Line', 'Alaska State Troopers', 'Highway Patrol']);
    assert.strictEqual(p.items.at(-1).id, `ss:${991005}`, 'the documentary Highway Patrol, not the drama');
    const none = await catalogPage('series', USER, { collection: 'nope' });
    assert.strictEqual(none.items.length, 0, 'an unknown collection matches nothing');
});

test('the home page has the Cop shows row, saves its rows, and after a restart serves them at once and rebuilds behind', async (t) => {
    if (!available) return t.skip();
    const first = await (await fetch(`${base}/home?kind=series`)).json();
    const cops = first.rows.find((r) => r.key === 'col-series-cops');
    assert.ok(cops, 'Cop shows row');
    assert.strictEqual(cops.title, 'Cop shows');
    assert.ok(!first.rows.some((r) => /movies/i.test(r.title)), `no row on the TV shows page is named for movies: ${first.rows.map((r) => r.title).join(', ')}`);
    assert.ok(first.rows.some((r) => r.title === 'New TV shows on your accounts'));
    assert.deepStrictEqual(cops.see, { kind: 'series', collection: 'cops', sort: 'popular' });
    const saved = await pg.query('SELECT rows FROM vod_home_cache WHERE user_id = $1 AND kind = $2', [USER, 'series']);
    assert.strictEqual(saved.rows[0].rows.length, first.rows.length, 'the build is saved');

    // A restart: a fresh copy of the route with an empty memory, and a saved build that is old.
    const marker = [{ key: 'saved', title: 'Saved build', items: [] }];
    await pg.query(`UPDATE vod_home_cache SET rows = $3, built_at = now() - interval '1 hour' WHERE user_id = $1 AND kind = $2`, [USER, 'series', JSON.stringify(marker)]);
    server.close();
    delete require.cache[require.resolve('../routes/vod/home')];
    const app = express();
    app.use((req, _res, next) => { req.user = { id: USER }; next(); });
    app.use('/api/vod', require('../routes/vod/home'));
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}/api/vod`;

    const fast = await (await fetch(`${base}/home?kind=series`)).json();
    assert.deepStrictEqual(fast.rows.map((r) => r.key), ['saved'], 'the saved build, without waiting for a new one');
    let rebuilt = null;
    for (let i = 0; i < 50 && !rebuilt; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const r = await pg.query('SELECT rows FROM vod_home_cache WHERE user_id = $1 AND kind = $2 AND built_at > now() - interval \'1 minute\'', [USER, 'series']);
        rebuilt = r.rows[0];
    }
    assert.ok(rebuilt, 'a stale build is rebuilt in the background');
    const next = await (await fetch(`${base}/home?kind=series`)).json();
    assert.ok(next.rows.some((r) => r.key === 'col-series-cops'), 'the next visit gets the rebuilt rows');
});
