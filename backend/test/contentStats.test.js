/**
 * Per-account content counts for the My IPTV Sources map (2026-11-25):
 * services/contentStats. Runs against iptvguru_test (skipped without it).
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const stats = require('../services/contentStats');

const USER = 992400, A = 992401;
let available = false;
const cleanup = async () => {
    await pg.query(`DROP TABLE IF EXISTS iptv_channels_p_${A}`);
    await pg.query('DELETE FROM movie_streams WHERE source_id = $1', [A]);
    await pg.query('DELETE FROM series_sources WHERE source_id = $1', [A]);
    await pg.query('DELETE FROM vod_categories WHERE source_id = $1', [A]);
    await pg.query('DELETE FROM iptv_sources WHERE id = $1', [A]);
    await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};
before(async () => {
    try { await pg.query('SELECT 1 FROM source_content_stats LIMIT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'stats', 'stats@x.invalid', 'x')`, [USER]);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url) VALUES ($1, $2, 'a', 'xtream', 'http://a.tv')`, [A, USER]);
    await pg.ensureChannelsPartition(A);
    await pg.query(`INSERT INTO iptv_channels_p_${A} (channel_id, source_id, name, group_title) VALUES
        ('1', $1, 'ESPN HD', 'USA'), ('2', $1, 'FOX FHD', 'USA'), ('3', $1, 'CNN', 'USA'),
        ('4', $1, 'Sky Sport 4K', 'UK'), ('5', $1, 'Nature', 'UHD | Docs'), ('6', $1, 'SHD Radio', 'Radio')`, [A]);
    await pg.query(`INSERT INTO vod_categories (source_id, kind, provider_category_id, name) VALUES ($1, 'movie', '9', '4K MOVIES'), ($1, 'movie', '1', 'Action')`, [A]);
    await pg.query(`INSERT INTO movie_streams (source_id, provider_stream_id, provider_name, provider_category_id) VALUES
        ($1, '1', 'Dune (2021)', '1'), ($1, '2', 'Dune 4K', '1'), ($1, '3', 'Avatar', '9')`, [A]);
    await pg.query(`INSERT INTO series_sources (source_id, provider_series_id, provider_name) VALUES ($1, '1', 'The Bear'), ($1, '2', 'Planet Earth UHD')`, [A]);
});
after(async () => { if (available) await cleanup(); await pg.pool.end(); });

test('counts channels, HD and 4K channels, movies, shows and 4K titles for one account', async (t) => {
    if (!available) return t.skip();
    await stats.computeFor(A);
    const row = (await pg.query('SELECT channels, hd_channels, uhd_channels, movies, series, uhd_movies, uhd_series FROM source_content_stats WHERE source_id = $1', [A])).rows[0];
    assert.deepStrictEqual(row, { channels: 6, hd_channels: 2, uhd_channels: 2, movies: 3, series: 2, uhd_movies: 2, uhd_series: 1 });
    const mine = await stats.forUser(USER);
    assert.strictEqual(mine.length, 1);
    assert.strictEqual(mine[0].channels, 6);
});
