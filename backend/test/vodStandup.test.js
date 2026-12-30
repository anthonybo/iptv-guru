/**
 * Stand-up comedy row (2026-11-26): the providers' stand-up categories (a topic in
 * services/vodServiceRows.js, kept in vod_service_titles), comedy only, newest releases
 * first. services/vodCollections.js, routes/vod/catalogQuery.js, routes/vod/home.js.
 * Runs against iptvguru_test (skipped without it).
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
const { TOPICS, SERVICES, rebuild } = require('../services/vodServiceRows');

const USER = 992700, WORKS = 992701, FAILS = 992702;
const TOPIC = 'Stand-up comedy';
let available = false, server, base;
const cleanup = async () => {
    await pg.query('DELETE FROM vod_catalog_movies WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM vod_service_titles WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM vod_home_cache WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM vod_service_meta WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM movie_streams WHERE source_id = ANY($1)', [[WORKS, FAILS]]);
    await pg.query('DELETE FROM vod_categories WHERE source_id = ANY($1)', [[WORKS, FAILS]]);
    await pg.query('DELETE FROM source_stream_tests WHERE source_id = ANY($1)', [[WORKS, FAILS]]);
    await pg.query('DELETE FROM iptv_sources WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};
// [key, title, year, genres, in the stand-up categories, added]
const ROWS = [
    ['pn:normand', 'Mark Normand: None Too Pleased', 2026, ['Comedy'], true, '2026-11-01'],
    ['pn:noah', 'Trevor Noah: Joy in the Trenches', 2026, ['Comedy'], true, '2026-11-20'],
    ['pn:chappelle', 'Dave Chappelle: The Unstoppable', 2025, ['Comedy'], true, '2026-11-25'],
    ['pn:gervais', 'Ricky Gervais: Mortality', 2025, ['Comedy'], true, '2026-10-01'],
    ['pn:carlin', 'George Carlin: Jammin\' in New York', 1992, ['Comedy'], true, '2026-11-26'],
    ['pn:unknown', 'Comic Live 2024', null, [], true, '2026-11-24'],             // not identified yet: kept
    ['pn:jerrywest', 'Jerry West: The Logo', 2026, ['Documentary'], true, '2026-11-26'], // same mixed category: not comedy
    ['pn:airplane', 'Airplane!', 1980, ['Comedy'], false, '2026-11-26'],          // a comedy, not stand-up
];

before(async () => {
    try { await pg.query('SELECT 1 FROM vod_service_titles LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'standup', 'standup@x.invalid', 'x')`, [USER]);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password) VALUES ($1, $3, 'works', 'xtream', 'http://w.tv', 'a', 'p'),
        ($2, $3, 'fails', 'xtream', 'http://f.tv', 'b', 'p')`, [WORKS, FAILS, USER]);
    await pg.query('INSERT INTO source_stream_tests (source_id, passed, tested) VALUES ($1, 3, 4), ($2, 0, 4)', [WORKS, FAILS]);
    let i = 1;
    for (const [key, name, year, genres, standup, added] of ROWS) {
        await pg.query(`INSERT INTO vod_catalog_movies (user_id, dedup_key, rep_stream_id, title, year, poster_url, enriched, genres, source_count, max_added_at, source_ids)
            VALUES ($1, $2, $3, $4, $5, 'http://p/x.jpg', true, $6, 1, $7, ARRAY[$8]::int[])`, [USER, key, 991000 + i++, name, year, genres, added, WORKS]);
        if (standup) await pg.query(`INSERT INTO vod_service_titles (user_id, kind, service, dedup_key) VALUES ($1, 'movie', $2, $3)`, [USER, TOPIC, key]);
    }
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: USER }; next(); });
    app.use('/api/vod', require('../routes/vod/home'));
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}/api/vod`;
});
after(async () => { server?.close(); if (available) await cleanup(); await pg.pool.end(); });

test('stand-up is a topic of its own, found in the providers\' categories, not a streaming service', () => {
    const t = TOPICS.find((x) => x.name === TOPIC);
    assert.ok(t && t.kinds.includes('movie'));
    for (const name of ['|EN| STAND-UP COMEDY', 'STAND-UP', '♦️ Stand Up Comedy ✔️', 'Standup', 'Comedy Specials']) assert.match(name, new RegExp(t.re, 'i'), name);
    assert.doesNotMatch('Comedy Movies', new RegExp(t.re, 'i'));
    assert.ok(!SERVICES.some((s) => s.name === TOPIC));
});

test('the stand-up row: comedy only, newest releases first, then newest on the accounts; pages without repeats', async (t) => {
    if (!available) return t.skip('no test database');
    const seen = [];
    let cursor = null;
    for (let page = 0; page < 3; page += 1) {
        const r = await catalogPage('movie', USER, { collection: 'standup', sort: 'newest', pageSize: 5, cursor });
        seen.push(...r.items.map((x) => x.title));
        if (!r.hasMore) break;
        cursor = r.nextCursor;
    }
    assert.deepStrictEqual(seen, [
        'Trevor Noah: Joy in the Trenches', 'Mark Normand: None Too Pleased', // 2026: the one added last first
        'Dave Chappelle: The Unstoppable', 'Ricky Gervais: Mortality',
        'George Carlin: Jammin\' in New York',
        'Comic Live 2024', // no year yet: last
    ]);
});

test('Movies home has a Stand-up comedy row whose See all opens newest first', async (t) => {
    if (!available) return t.skip('no test database');
    const d = await (await fetch(`${base}/home?kind=movie`)).json();
    const row = d.rows.find((r) => r.key === 'col-movie-standup');
    assert.ok(row, `rows: ${d.rows.map((r) => r.key).join(', ')}`);
    assert.strictEqual(row.title, 'Stand-up comedy');
    assert.deepStrictEqual(row.see, { kind: 'movie', collection: 'standup', sort: 'newest' });
    assert.strictEqual(row.items[0].title, 'Trevor Noah: Joy in the Trenches');
    assert.ok(!row.items.some((x) => x.title === 'Jerry West: The Logo' || x.title === 'Airplane!'));
});

test('a stand-up category on an account that fails its stream test still marks the title; services read working accounts only', async (t) => {
    if (!available) return t.skip('no test database');
    // The failing account files a special under STAND-UP and a film under NETFLIX MOVIES.
    await pg.query(`INSERT INTO vod_categories (source_id, kind, provider_category_id, name) VALUES ($1, 'movie', '18', 'STAND-UP'), ($1, 'movie', '19', 'NETFLIX MOVIES')`, [FAILS]);
    await pg.query(`INSERT INTO movie_streams (source_id, provider_stream_id, provider_name, provider_category_id) VALUES
        ($1, 'su1', 'Tom Segura: Teacher', '18'), ($1, 'nf1', 'Some Film', '19')`, [FAILS]);
    await rebuild(USER, 'movie');
    const r = await pg.query('SELECT service, dedup_key FROM vod_service_titles WHERE user_id = $1 ORDER BY 1, 2', [USER]);
    const md5 = (await pg.query("SELECT 'pn:' || md5(lower(trim('Tom Segura: Teacher'))) AS k")).rows[0].k;
    assert.deepStrictEqual(r.rows, [{ service: TOPIC, dedup_key: md5 }]);
});
