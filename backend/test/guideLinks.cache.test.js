/**
 * The guide's links from the per-account cache (workers/feedCache.js): the same links as before, reading
 * only the accounts that changed, and writing only what differs. Runs against the test database.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const guideLinks = require('../workers/guideLinks');

const USER = 990960;
const [A, B, C] = [990961, 990962, 990963];
const EPG = 'gl-cache-epg';
const LINEUP = [['ESPN.us2', 'ESPN'], ['CNN.us2', 'CNN'], ['HBO.us2', 'HBO East'], ['KATU-DT.us_locals1', 'KATU-DT']];
let client;
const q = async (sql, params) => (await client.query(sql, params)).rows;

/** Names and tvg-ids decide links; a few of each so that ties and the "different names" votes matter. */
const channels = (src, extra = []) => [
  ...Array.from({ length: 4 }, (_, i) => ({ id: `${src}_e${i}`, name: i % 2 ? 'US| ESPN HD' : 'US| ESPN FHD', group: 'USA SPORTS' })),
  { id: `${src}_k`, name: 'US| ABC KATU PORTLAND', group: 'US LOCALS' }, { id: `${src}_h`, name: 'HBO', group: 'United States' },
  { id: `${src}_t`, name: 'Stream 1', group: 'EVENTS', tvg: 'ESPN.us2' }, { id: `${src}_uk`, name: 'UK| SKY', group: 'UK' }, ...extra
].map((c) => ({ ...c, tvgId: c.tvg || '', tvg_id: c.tvg || '', group_title: c.group, groupTitle: c.group, url: `http://10.0.0.${src % 200}/${c.id}`, stream_url: `http://10.0.0.${src % 200}/${c.id}` }));
const save = (src, extra) => pg.saveChannels(channels(src, extra), src);

/** The rebuild's connection, noting the accounts it reads and the rows its writes touch. */
function spy() {
  const s = { read: [], looked: [], wrote: 0, hook: null };
  s.query = async (sql, params) => {
    const src = Number((/FROM iptv_channels WHERE source_id = (\d+)/.exec(sql) || [])[1]);
    if (src) (/ORDER BY ctid/.test(sql) ? s.read : s.looked).push(src);
    assert.ok(!/iptv_channels_search/.test(sql), 'the channel search is not read');
    const res = await client.query(sql, params);
    if (/(DELETE FROM|INSERT INTO) epg_guide_(links|channels|account)/.test(sql)) s.wrote += res.rowCount;
    if (s.hook && src && /ORDER BY ctid/.test(sql)) { const f = s.hook; s.hook = null; await f(); }
    return res;
  };
  return s;
}
/** Each connection reports its row counts up to 10 s late; the sync then just reads an account once more than needed. Here: now. */
const settle = async () => {
  const idle = await Promise.all(Array.from({ length: pg.pool.idleCount }, () => pg.pool.connect()));
  for (const c of [client, ...idle]) await c.query('SELECT pg_stat_force_next_flush()');
  idle.forEach((c) => c.release());
  await new Promise((r) => setTimeout(r, 100));
};
const build = async (opts = {}) => { const s = opts.db || spy(); s.result = await guideLinks.buildLinks(s, USER, { sourceIds: [EPG], ...opts, db: undefined }); return s; };
const built = () => q(`INSERT INTO epg_guide_link_state (user_id, inputs, built_at) VALUES ($1, 'x', now()) ON CONFLICT (user_id) DO UPDATE SET built_at = now()`, [USER]);
const links = () => q('SELECT epg_channel_id AS e, iptv_source_id AS s, iptv_channel_id AS c, method, score FROM epg_guide_links WHERE user_id = $1 ORDER BY 1, 2, 3', [USER]);
const guide = () => q('SELECT epg_channel_id AS e, name, category, state, feed_count, feeds FROM epg_guide_channels WHERE user_id = $1 ORDER BY 1', [USER]);

async function cleanup() {
  for (const t of ['epg_guide_links', 'epg_guide_channels', 'epg_guide_account_feeds', 'epg_guide_link_state', 'epg_guide_feed_cache']) await q(`DELETE FROM ${t} WHERE user_id = $1`, [USER]);
  await q('DELETE FROM epg_channels WHERE source_id = $1', [EPG]); await q('DELETE FROM epg_sources WHERE id = $1', [EPG]);
  await q('DELETE FROM iptv_channels_search WHERE user_id = $1', [USER]);
  await q('DELETE FROM iptv_sources WHERE user_id = $1', [USER]);
  for (const id of [A, B, C]) await q(`DROP TABLE IF EXISTS iptv_channels_p_${id}`);
  await q('DELETE FROM users WHERE id = $1', [USER]);
}
before(async () => {
  client = await pg.pool.connect();
  await q('CREATE TABLE IF NOT EXISTS epg_guide_link_state (user_id integer PRIMARY KEY, inputs text NOT NULL, built_at timestamptz NOT NULL DEFAULT NOW())');
  await cleanup();
  await q(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'gl-cache', 'gl-cache@x.invalid', 'x')`, [USER]);
  for (const id of [A, B, C]) await q(`INSERT INTO iptv_sources (id, user_id, name, type, url, last_refresh_status) VALUES ($1, $2, $3, 'm3u', $4, 'success')`, [id, USER, `acct ${id}`, `http://10.0.0.${id % 200}:8080`]);
  await q('INSERT INTO epg_sources (id, name) VALUES ($1, $1)', [EPG]);
  await q('INSERT INTO epg_channels (id, source_id, name) SELECT i, $1, n FROM unnest($2::text[], $3::text[]) AS t(i, n)', [EPG, LINEUP.map((l) => l[0]), LINEUP.map((l) => l[1])]);
  for (const id of [A, B, C]) await save(id);
  await settle();
});
after(async () => { await cleanup().finally(() => client.release()); await pg.pool.end(); });

test('links the same feeds as reading the channel search did', async () => {
  await q(`INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, stream_url, tvg_id, group_title)
    SELECT source_id, channel_id, $1, name, stream_url, tvg_id, group_title FROM iptv_channels WHERE source_id = ANY($2) ORDER BY source_id, ctid ON CONFLICT DO NOTHING`, [USER, [A, B, C]]);
  await guideLinks.buildLinks(client, USER, { sourceIds: [EPG], cached: false });
  const [was, rows] = [await links(), await guide()];
  assert.equal(was.length, 3 * 7);
  await q('DELETE FROM epg_guide_links WHERE user_id = $1', [USER]); await q('DELETE FROM epg_guide_channels WHERE user_id = $1', [USER]);
  const s = await build();
  assert.deepEqual(s.read, [A, B, C]);
  assert.deepEqual(await links(), was);
  const anyOrder = (list) => list.map((g) => ({ ...g, feeds: [...g.feeds].sort((x, y) => x.sourceId - y.sourceId) })); // equal accounts come in any order
  assert.deepEqual(anyOrder(await guide()), anyOrder(rows));
  assert.match(rows.find((r) => r.e === 'ESPN.us2').feeds[0].url, /^http:\/\/10\.0\.0\./);
});

test('with nothing changed, reads no account, looks up no feed and writes no row', async () => {
  await built();
  const s = await build();
  assert.deepEqual([s.read, s.looked, s.wrote, s.result.reread], [[], [], 0, 0]);
});

test('reads just the account that changed: saved again, one name edited, one channel deleted', async () => {
  await built();
  await save(B, [{ id: `${B}_cnn`, name: 'US| CNN HD', group: 'USA NEWS' }]); await settle();
  let s = await build();
  assert.deepEqual([s.read, s.looked], [[B], [B]]);
  assert.equal((await links()).filter((l) => l.e === 'CNN.us2').length, 1);
  assert.ok(s.wrote > 0 && s.wrote < 8, `${s.wrote} rows written`);

  await q('UPDATE iptv_channels SET name = $2 WHERE source_id = $1 AND channel_id = $3', [A, 'US| CNN', `${A}_e0`]); await settle();
  s = await build();
  assert.deepEqual(s.read, [A]);
  assert.deepEqual((await links()).filter((l) => l.e === 'CNN.us2').map((l) => l.s), [A, B]);

  await q('DELETE FROM iptv_channels WHERE source_id = $1 AND channel_id = $2', [A, `${A}_e0`]); await settle();
  s = await build();
  assert.deepEqual(s.read, [A]);
  assert.deepEqual((await links()).filter((l) => l.e === 'CNN.us2').map((l) => l.s), [B]);
});

test('an account saved while it is being read is read again next time', async () => {
  await q('DELETE FROM epg_guide_feed_cache WHERE user_id = $1 AND iptv_source_id = $2', [USER, C]);
  const s = spy();
  s.hook = async () => { await save(C, [{ id: `${C}_cnn`, name: 'US| CNN HD', group: 'USA NEWS' }]); await settle(); };
  await build({ db: s });
  assert.deepEqual((await links()).filter((l) => l.e === 'CNN.us2').map((l) => l.s), [B]);
  assert.deepEqual((await build()).read, [C]);
  assert.deepEqual((await links()).filter((l) => l.e === 'CNN.us2').map((l) => l.s), [B, C]);
});

test("a feed's new address reaches the guide, also when the run before stopped after reading", async () => {
  await built();
  await q("UPDATE iptv_channels SET stream_url = 'http://new.invalid/' || channel_id WHERE source_id = $1", [B]); await settle();
  const s = spy(); // reads B, then stops before the guide is written
  await assert.rejects(build({ db: s, pause: async () => { throw new Error('stopped'); } }), /stopped/);
  assert.deepEqual(s.read, [B]);
  const next = await build();
  assert.deepEqual([next.read, next.looked], [[], [B]]);
  const urls = (await guide()).flatMap((g) => g.feeds).filter((f) => f.sourceId === B).map((f) => f.url);
  assert.ok(urls.length > 2 && urls.every((u) => u.startsWith('http://new.invalid/')), urls.join());
});

test('a new lineup is linked without reading any account; a removed account goes entirely', async () => {
  await q("DELETE FROM epg_channels WHERE source_id = $1 AND id = 'HBO.us2'", [EPG]);
  let s = await build();
  assert.deepEqual(s.read, []);
  assert.equal((await links()).some((l) => l.e === 'HBO.us2') || (await guide()).some((g) => g.e === 'HBO.us2'), false);
  await q('DELETE FROM iptv_sources WHERE id = $1', [C]);
  s = await build();
  assert.deepEqual(s.read, []);
  assert.equal((await links()).some((l) => l.s === C) || (await guide()).some((g) => g.feeds.some((f) => f.sourceId === C)), false);
  assert.deepEqual((await q('SELECT iptv_source_id AS s FROM epg_guide_feed_cache WHERE user_id = $1 UNION ALL SELECT iptv_source_id FROM epg_guide_account_feeds WHERE user_id = $1 ORDER BY 1', [USER])).map((r) => r.s), [A, A, B, B]);
});
