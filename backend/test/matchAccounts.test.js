/**
 * A match keeps the account its channel is on. Older ones have none stored; those use whichever
 * of the user's accounts carries the channel, and never disappear.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb'); // never the live database

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const { getMatchedChannelRows, saveMatch } = require('../services/epgMatchService');

const USER = 992811, MINE = 992811, OTHER = 992812, SOMEONE = 992813;
const cleanup = async () => {
  await pg.query('DELETE FROM epg_matches WHERE user_id = $1', [USER]);
  await pg.query('DELETE FROM iptv_channels WHERE source_id = ANY($1)', [[MINE, OTHER, SOMEONE]]);
  await pg.query('DELETE FROM iptv_channels_search WHERE source_id = ANY($1)', [[MINE, OTHER, SOMEONE]]);
  await pg.query('DELETE FROM iptv_sources WHERE id = ANY($1)', [[MINE, OTHER, SOMEONE]]);
  await pg.query('DELETE FROM users WHERE id = ANY($1)', [[USER, SOMEONE]]);
};
before(async () => {
  await cleanup();
  await pg.query("INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'macc', 'macc@x.invalid', 'x'), ($2, 'macc2', 'macc2@x.invalid', 'x')", [USER, SOMEONE]);
  await pg.query("INSERT INTO iptv_sources (id, user_id, name, type, url) VALUES ($1, $3, 'a', 'm3u', 'http://x.invalid'), ($2, $3, 'b', 'm3u', 'http://y.invalid'), ($4, $4, 'c', 'm3u', 'http://z.invalid')", [MINE, OTHER, USER, SOMEONE]);
  for (const [ch, src] of [['zz_1', MINE], ['zz_1', OTHER], ['zz_1', SOMEONE], ['zz_2', SOMEONE]]) {
    await pg.query("INSERT INTO iptv_channels (channel_id, source_id, name, stream_url) VALUES ($1, $2, 'N', 'http://s.invalid')", [ch, src]);
    await pg.query("INSERT INTO iptv_channels_search (channel_id, source_id, user_id, name) VALUES ($1, $2, $3, 'N') ON CONFLICT DO NOTHING", [ch, src, src === SOMEONE ? SOMEONE : USER]);
  }
});
beforeEach(() => pg.query('DELETE FROM epg_matches WHERE user_id = $1', [USER]));
after(async () => { await cleanup(); await pg.pool.end(); });

const stored = async () => (await pg.query('SELECT epg_channel_id, iptv_source_id FROM epg_matches WHERE user_id = $1', [USER])).rows;

test('a match without an account is found on one of the user\'s own, never on someone else\'s', async () => {
  await saveMatch('zz_s1', USER, 'zz_1', 'guide.a');
  await saveMatch('zz_s1', USER, 'zz_2', 'guide.b');
  const rows = await getMatchedChannelRows(USER);
  assert.deepStrictEqual(rows.map((r) => r.iptv_channel_id), ['zz_1']);
  assert.ok([MINE, OTHER].includes(rows[0].source_id));
});

test('a match with an account uses that one, and a later fix that does not name it keeps it', async () => {
  await saveMatch('zz_s1', USER, 'zz_1', 'guide.a', false, OTHER);
  assert.deepStrictEqual((await getMatchedChannelRows(USER)).map((r) => r.source_id), [OTHER]);
  await saveMatch('zz_s2', USER, 'zz_1', 'guide.new', false, null);
  assert.deepStrictEqual(await stored(), [{ epg_channel_id: 'guide.new', iptv_source_id: OTHER }]);
});

test('a stream request that names no account finds one that has the channel, only among its own', async () => {
  const { findAccount } = require('../services/channelAccount');
  assert.strictEqual(await findAccount({ channelId: 'zz_1', sessionId: 'none', userId: USER }), MINE);
  assert.strictEqual(await findAccount({ channelId: 'zz_2', sessionId: 'none', userId: USER }), null);
  assert.strictEqual(await findAccount({ channelId: 'zz_1', sessionId: 'none', userId: null }), null);
  const { findAccountLoosely } = require('../services/channelAccount');
  await pg.query("UPDATE iptv_channels_search SET tvg_id = 'zz.guide' WHERE source_id = $1 AND channel_id = 'zz_1'", [OTHER]);
  assert.strictEqual(await findAccountLoosely({ channelId: 'zz.guide', sessionId: 'none', userId: USER }), OTHER);
  assert.strictEqual(await findAccountLoosely({ channelId: 'channel_zz_1', sessionId: 'none', userId: USER }), MINE);
  assert.strictEqual(await findAccountLoosely({ channelId: 'zz.guide', sessionId: 'none', userId: null }), null);
  // Added without signing in: known by its session, and not in the search table.
  await pg.query("UPDATE iptv_sources SET user_id = NULL, session_id = 'zz_anon' WHERE id = $1", [SOMEONE]);
  await pg.query('DELETE FROM iptv_channels_search WHERE source_id = $1', [SOMEONE]);
  assert.strictEqual(await findAccount({ channelId: 'zz_2', sessionId: 'zz_anon', userId: null }), SOMEONE);
});

test('a save that fails leaves the old match', async () => {
  await saveMatch('zz_s1', USER, 'zz_1', 'guide.a', false, MINE);
  await assert.rejects(saveMatch(null, USER, 'zz_1', 'guide.new', false, 2 ** 40));
  assert.deepStrictEqual(await stored(), [{ epg_channel_id: 'guide.a', iptv_source_id: MINE }]);
});
