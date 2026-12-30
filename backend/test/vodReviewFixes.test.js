/**
 * Movies & TV fixes from the 2026-11-26 review: My List for titles with no
 * match yet, short items not marked watched at once, a database error answered
 * with 500 instead of exiting the server, a failed movie count not "pending",
 * and a failing service-row rebuild backing off. Runs against iptvguru_test.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const pg = require('../services/postgresService');
const { known } = require('../routes/sourceStats');
const serviceRows = require('../services/vodServiceRows');

const USER = 992630;
let available = false, server, base;
const cleanup = async () => {
    await pg.query('DELETE FROM vod_list WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM vod_progress WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM vod_service_meta WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM vod_catalog_movies WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};
before(async () => {
    try { await pg.query('SELECT 1 FROM vod_list LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'vodfix', 'vodfix@x.invalid', 'x')`, [USER]);
    await pg.query(`INSERT INTO vod_catalog_movies (user_id, dedup_key, rep_stream_id, title, year, poster_url, enriched, genres, source_count)
        VALUES ($1, 'pn:obscure', 993001, 'An Obscure Film', 1971, 'http://p/o.jpg', false, '{}', 1)`, [USER]);
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: USER }; next(); });
    app.use('/api/vod', require('../routes/vod/home'));
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}/api/vod`;
});
after(async () => { server?.close(); if (available) await cleanup(); await pg.pool.end(); });

test('My List shows a title with no match yet (ms: id) with its name and poster', async (t) => {
    if (!available) return t.skip();
    assert.strictEqual((await fetch(`${base}/list/ms:993001`, { method: 'PUT' })).status, 200);
    const { list } = await (await fetch(`${base}/list`)).json();
    assert.deepStrictEqual(list.map((x) => [x.id, x.title, x.poster_url, x.year]), [['ms:993001', 'An Obscure Film', 'http://p/o.jpg', 1971]]);
});

test('a 4-minute short is not watched 10 s in; a film 3 minutes from the end is', async (t) => {
    if (!available) return t.skip();
    const save = async (itemId, position, duration) => (await fetch(`${base}/progress`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId, position, duration }) })).json();
    assert.strictEqual((await save('m:993101', 10, 240)).finished, false);
    assert.strictEqual((await save('m:993101', 230, 240)).finished, true, '95% in');
    assert.strictEqual((await save('m:993102', 6000, 6180)).finished, true, 'the credits of a long film');
});

test('a database error on these routes answers 500, and the server keeps running', async (t) => {
    if (!available) return t.skip();
    const real = pg.query;
    pg.query = async () => { throw new Error('canceling statement due to statement timeout'); };
    try {
        for (const [method, path] of [['GET', '/progress/m:1'], ['DELETE', '/progress/m:1'], ['GET', '/list'], ['PUT', '/list/m:1'], ['DELETE', '/list/m:1']]) {
            const r = await fetch(`${base}${path}`, { method });
            assert.strictEqual(r.status, 500, `${method} ${path}`);
        }
    } finally { pg.query = real; }
    assert.strictEqual((await fetch(`${base}/list`)).status, 200, 'still serving');
});

test('an account whose movie count failed is not "waiting to be counted"', () => {
    const working = { type: 'xtream', last_refresh_status: 'success' };
    assert.strictEqual(known({ ...working, movies_known: false, series_known: false, vod_count_error: null }).vodCounted, false, 'waiting');
    assert.strictEqual(known({ ...working, movies_known: false, series_known: false, vod_count_error: 'get_vod_streams did not return a list' }).vodCounted, null, 'failed: not waiting');
    assert.strictEqual(known({ ...working, movies_known: true, series_known: true, vod_count_error: null }).vodCounted, true);
});

test('a failed service-row rebuild is tried again in 30 minutes, not on the next tick', async (t) => {
    if (!available) return t.skip();
    await serviceRows.backOff(USER, 'movie');
    const r = await pg.query(`SELECT computed_at < now() - interval '6 hours' AS due, round(extract(epoch FROM (computed_at + interval '6 hours' - now())) / 60) AS mins
                                FROM vod_service_meta WHERE user_id = $1 AND kind = 'movie'`, [USER]);
    assert.strictEqual(r.rows[0].due, false);
    assert.strictEqual(Number(r.rows[0].mins), 30);
});
