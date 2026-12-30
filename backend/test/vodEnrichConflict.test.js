/**
 * Enrichment (2026-11-26): a title already known by its title and year, under
 * another IMDb id or none, links to that entry instead of failing on the
 * (title_norm, year) key every tick. Runs against iptvguru_test.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const { _test: { upsertCanonicalMovie, upsertCanonicalSeries, lastsForRow } } = require('../services/tmdbEnrichmentService');

const TITLE = 'Zz Conflict Test Film 4471';
let available = false;
const cleanup = async () => {
    await pg.query('DELETE FROM movies WHERE title = $1', [TITLE]);
    await pg.query('DELETE FROM series WHERE title = $1', [TITLE]);
};
before(async () => {
    try { await pg.query('SELECT 1 FROM movies LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
});
after(async () => { if (available) await cleanup(); await pg.pool.end(); });

const row = (over) => ({ title: TITLE, year: 2019, overview: 'Plot.', poster_url: 'http://p/x.jpg', backdrop_url: null, runtime_secs: 5400, genres: ['Drama'],
    director: null, cast_json: [], rating_tmdb: 7.1, released_on: null, trailer_youtube_id: null, ...over });

test('a movie known by title and year (no IMDb id) is linked, and takes the IMDb id', async (t) => {
    if (!available) return t.skip();
    const first = await upsertCanonicalMovie(row({ imdb_id: null }));
    const again = await upsertCanonicalMovie(row({ imdb_id: 'tt99044710' }));
    assert.strictEqual(again, first);
    const r = await pg.query('SELECT imdb_id FROM movies WHERE id = $1', [first]);
    assert.strictEqual(r.rows[0].imdb_id, 'tt99044710');
});

test('a different title (another IMDb id) with the same name and year is not linked, and does not overwrite it', async (t) => {
    if (!available) return t.skip();
    const first = await upsertCanonicalMovie(row({ imdb_id: 'tt99044730', year: 2018, overview: 'The first film.' }));
    await assert.rejects(upsertCanonicalMovie(row({ imdb_id: 'tt99044739', year: 2018, overview: 'Another film.', poster_url: 'http://p/other.jpg' })),
        (e) => e.code === '23505' && lastsForRow(e), 'rejected as an error that marks the row tried');
    const r = (await pg.query('SELECT imdb_id, overview, poster_url FROM movies WHERE id = $1', [first])).rows[0];
    assert.deepStrictEqual(r, { imdb_id: 'tt99044730', overview: 'The first film.', poster_url: 'http://p/x.jpg' });
});

test('only errors that will repeat mark a row tried; a timeout or lost connection does not', () => {
    assert.ok(lastsForRow(Object.assign(new Error('dup'), { code: '23505' })));
    assert.ok(lastsForRow(Object.assign(new Error('bad value'), { code: '22P02' })));
    assert.ok(lastsForRow(new TypeError("Cannot read properties of undefined (reading 'title')")));
    assert.ok(!lastsForRow(new Error('timeout exceeded when trying to connect')));
    assert.ok(!lastsForRow(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })));
    assert.ok(!lastsForRow(Object.assign(new Error('connection terminated'), { code: '08006' })));
});

test('the same for a show', async (t) => {
    if (!available) return t.skip();
    const first = await upsertCanonicalSeries(row({ imdb_id: null }));
    assert.strictEqual(await upsertCanonicalSeries(row({ imdb_id: 'tt99044720' })), first);
    await assert.rejects(upsertCanonicalSeries(row({ imdb_id: 'tt99044729', overview: 'Another show.' })), (e) => e.code === '23505');
    assert.strictEqual((await pg.query('SELECT overview FROM series WHERE id = $1', [first])).rows[0].overview, 'Plot.');
});
