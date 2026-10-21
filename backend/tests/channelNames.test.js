/**
 * Integration tests for the distinct channel-name table (migration 056) and
 * the search-shadow cleanup that keeps it honest.
 *
 * Run:
 *   node --test backend/tests/channelNames.test.js
 *
 * Runs against the dev postgres database with a sentinel user + source
 * (unlike saveChannels.test.js, whose source has no owner, so its shadow
 * insert fails the user_id NOT NULL constraint). Cleans up after itself.
 */

require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const cleanup = require('../services/expiredSourceCleanup');

const TEST_USER_ID = 9990056;
const TEST_SOURCE_ID = 9990056;

const channel = (id, name) => ({
    id: `test56_${id}`,
    name,
    url: `http://test56.local/${id}`,
    logo: '',
    group: 'TEST56',
    tvgId: null
});

async function names() {
    const { rows } = await pg.query(
        'SELECT name FROM iptv_channel_names WHERE user_id = $1 ORDER BY name',
        [TEST_USER_ID]
    );
    return rows.map((r) => r.name);
}

async function searchRows() {
    const { rows } = await pg.query(
        'SELECT count(*)::int AS n FROM iptv_channels_search WHERE source_id = $1',
        [TEST_SOURCE_ID]
    );
    return rows[0].n;
}

async function teardown() {
    await pg.query('DELETE FROM iptv_channels WHERE source_id = $1', [TEST_SOURCE_ID]);
    await pg.query('DELETE FROM iptv_channels_search WHERE source_id = $1', [TEST_SOURCE_ID]);
    await pg.query('DELETE FROM iptv_channel_names WHERE user_id = $1', [TEST_USER_ID]);
}

test.before(async () => {
    await pg.query(
        `INSERT INTO users (id, username, email, password_hash)
         VALUES ($1, 'test_channel_names_56', 'test56@test.local', 'x')
         ON CONFLICT (id) DO NOTHING`,
        [TEST_USER_ID]
    );
    await pg.query(
        `INSERT INTO iptv_sources (id, user_id, name, type, url, username, password)
         VALUES ($1, $2, 'TEST_CHANNEL_NAMES', 'xtream', 'http://test56.local', 't', 't')
         ON CONFLICT (id) DO NOTHING`,
        [TEST_SOURCE_ID, TEST_USER_ID]
    );
    await pg.ensureChannelsPartition(TEST_SOURCE_ID);
    await teardown();
});

test.after(async () => {
    await teardown();
    await pg.query('DROP TABLE IF EXISTS iptv_channels_p_' + TEST_SOURCE_ID);
    await pg.query('DELETE FROM iptv_sources WHERE id = $1', [TEST_SOURCE_ID]);
    await pg.query('DELETE FROM users WHERE id = $1', [TEST_USER_ID]);
    await pg.pool.end();
});

test('saveChannels indexes the source\'s distinct names', async () => {
    await pg.saveChannels([
        channel(1, 'Test56 Sports HD'),
        channel(2, 'Test56 Sports HD'), // same name, second row
        channel(3, 'Test56 News')
    ], TEST_SOURCE_ID);
    assert.strictEqual(await searchRows(), 3);
    assert.deepStrictEqual(await names(), ['Test56 News', 'Test56 Sports HD']);
});

test('purgeOrphanedSearchRows drops shadow rows only when the source has no channels', async () => {
    await pg.saveChannels([channel(1, 'Test56 Orphan')], TEST_SOURCE_ID);

    await cleanup.purgeOrphanedSearchRows();
    assert.strictEqual(await searchRows(), 1, 'a live source must keep its search rows');

    // Clear channels the way the old expired purge did: iptv_channels only.
    await pg.query('DELETE FROM iptv_channels WHERE source_id = $1', [TEST_SOURCE_ID]);
    await cleanup.purgeOrphanedSearchRows();
    assert.strictEqual(await searchRows(), 0, 'orphaned search rows must be removed');
});

test('reconcileChannelNames prunes names no row carries and restores missing ones', async () => {
    await pg.saveChannels([channel(1, 'Test56 Kept')], TEST_SOURCE_ID);
    await pg.query(
        `INSERT INTO iptv_channel_names (user_id, name) VALUES ($1, 'Test56 Stale')`,
        [TEST_USER_ID]
    );
    await pg.query(
        `DELETE FROM iptv_channel_names WHERE user_id = $1 AND name = 'Test56 Kept'`,
        [TEST_USER_ID]
    );

    await cleanup.reconcileChannelNames();
    assert.deepStrictEqual(await names(), ['Test56 Kept']);
});
