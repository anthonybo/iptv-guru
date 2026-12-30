/**
 * Integration tests for the "airing now" copy (migration 057) and the two
 * lookups that read it: getAiringTitles (per-batch scoring) and
 * findChannelsByEpg (Play's TV-guide pre-pass).
 *
 * Run:
 *   node --test backend/test/epgAiringNow.test.js
 *
 * Plants sentinel rows straight into epg_airing_now and removes them after.
 * The 5-minute rebuild deletes every row, so a test that straddles a rebuild
 * can fail spuriously; rerun it.
 */
process.env.POSTGRES_DB = require('./helpers/testDb'); // never the live database
require('dotenv').config({ quiet: true });
const test = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const { getAiringTitles } = require('../services/epgAiringNowService');
const { findChannelsByEpg } = require('../utils/epgSearch');

const TEST_USER_ID = 9990057;
const TEST_SOURCE_ID = 9990057;
const TVG = 'TEST057.airing';
const TVG_PAST = 'TEST057.ended';

async function teardown() {
  await pg.query('DELETE FROM epg_airing_now WHERE channel_id IN ($1, $2)', [TVG, TVG_PAST]);
  await pg.query('DELETE FROM iptv_channels_search WHERE source_id = $1', [TEST_SOURCE_ID]);
}

test.before(async () => {
  await pg.query(
    `INSERT INTO users (id, username, email, password_hash)
     VALUES ($1, 'test_airing_now_57', 'test57@test.local', 'x') ON CONFLICT (id) DO NOTHING`,
    [TEST_USER_ID]
  );
  await pg.query(
    `INSERT INTO iptv_sources (id, user_id, name, type, url, username, password)
     VALUES ($1, $2, 'TEST_AIRING_NOW', 'xtream', 'http://test57.local', 't', 't') ON CONFLICT (id) DO NOTHING`,
    [TEST_SOURCE_ID, TEST_USER_ID]
  );
  await teardown();
  // Same column types as epg_programs: timestamp WITHOUT time zone, holding UTC.
  await pg.query(
    `INSERT INTO epg_airing_now (channel_id, source_id, title, start_time, stop_time) VALUES
       ($1, 'test', 'NHL Hockey: Anaheim Ducks at New York Islanders', (NOW() AT TIME ZONE 'UTC') - interval '30 minutes', (NOW() AT TIME ZONE 'UTC') + interval '2 hours'),
       ($2, 'test', 'NHL Hockey: Anaheim Ducks at New York Islanders', (NOW() AT TIME ZONE 'UTC') - interval '4 hours', (NOW() AT TIME ZONE 'UTC') - interval '1 hour')`,
    [TVG, TVG_PAST]
  );
  await pg.query(
    `INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, stream_url, tvg_id)
     VALUES ($1, 'test57_1', $2, 'Test57 Sports', 'http://test57.local/1', $3),
            ($1, 'test57_2', $2, 'Test57 Replay', 'http://test57.local/2', $4)`,
    [TEST_SOURCE_ID, TEST_USER_ID, TVG, TVG_PAST]
  );
});

test.after(async () => {
  await teardown();
  await pg.query('DELETE FROM iptv_sources WHERE id = $1', [TEST_SOURCE_ID]);
  await pg.query('DELETE FROM users WHERE id = $1', [TEST_USER_ID]);
  await pg.pool.end();
});

const islanders = { full: ['new york islanders'], mascot: [], abbr: ['nyi'], short: ['islanders'], manual: [], city: ['new york'] };
const ducks = { full: ['anaheim ducks'], mascot: [], abbr: ['ana'], short: ['ducks'], manual: [], city: ['anaheim'] };

test('getAiringTitles returns what is on now and ignores what has ended', async () => {
  const titles = await getAiringTitles([TVG, TVG_PAST, 'TEST057.unknown']);
  assert.deepStrictEqual([...titles.entries()], [[TVG, 'NHL Hockey: Anaheim Ducks at New York Islanders']]);
});

test('findChannelsByEpg finds the user channel airing both teams now', async () => {
  const hits = await findChannelsByEpg({ homeAliases: islanders, awayAliases: ducks, userId: TEST_USER_ID });
  assert.deepStrictEqual(hits.map((h) => h.channel.id), ['test57_1']);
  assert.match(hits[0].epgTitle, /Ducks at New York Islanders/);
});

test('findChannelsByEpg honours source exclusions', async () => {
  const hits = await findChannelsByEpg({ homeAliases: islanders, awayAliases: ducks, userId: TEST_USER_ID, excludeSourceIds: [TEST_SOURCE_ID] });
  assert.deepStrictEqual(hits, []);
});
