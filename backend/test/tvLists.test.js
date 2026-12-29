/**
 * The user's own channel lists: each one a TV login of its own, changed without touching another
 * list or the provider's channels. Runs on the test database (iptvguru_test).
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = 'iptvguru_test'; // never the live database

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const pg = require('../services/postgresService');
const lists = require('../services/tvLists/lists');
const channels = require('../services/tvLists/channels');
const { available } = require('../services/tvLists/available');
const { feedsFor, feedsOf, rest, forget } = require('../services/tvLists/feeds');
const { programsFor, HOUR } = require('../services/tvLists/programs');
const { bringOver, hasOldLogin, plain } = require('../services/tvLists/bringOver');

const ME = 992821, OTHER = 992822, A = 992821, B = 992822, THEIRS = 992823;
const G = 'zz_guide';
const cleanup = async () => {
  for (const t of ['tv_lists', 'epg_guide_channels', 'epg_matches', 'credentials']) await pg.query(`DELETE FROM ${t} WHERE user_id = ANY($1)`, [[ME, OTHER]]);
  await pg.query('DELETE FROM epg_guide_programs WHERE source_id = $1', [G]);
  await pg.query('DELETE FROM iptv_channels WHERE source_id = ANY($1)', [[A, B, THEIRS]]);
  await pg.query('DELETE FROM iptv_channels_search WHERE source_id = ANY($1)', [[A, B, THEIRS]]);
  await pg.query('DELETE FROM iptv_sources WHERE id = ANY($1)', [[A, B, THEIRS]]);
  await pg.query('DELETE FROM users WHERE id = ANY($1)', [[ME, OTHER]]);
};
const guideRow = (id, name, category, feeds) => pg.query(`
  INSERT INTO epg_guide_channels (user_id, epg_source_id, epg_channel_id, name, category, logo, feed_count, feeds)
  VALUES ($1, $2, $3, $4, $5, 'http://l.invalid/x.png', $6, $7)`, [ME, G, id, name, category, feeds.length, JSON.stringify(feeds)]);

before(async () => {
  await cleanup();
  await pg.query("INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'tvl1', 'tvl1@x.invalid', 'x'), ($2, 'tvl2', 'tvl2@x.invalid', 'x')", [ME, OTHER]);
  await pg.query("INSERT INTO iptv_sources (id, user_id, name, type, url) VALUES ($1, $4, 'a', 'm3u', 'http://a.invalid'), ($2, $4, 'b', 'm3u', 'http://b.invalid'), ($3, $5, 'c', 'm3u', 'http://c.invalid')", [A, B, THEIRS, ME, OTHER]);
  for (const [src, user] of [[A, ME], [B, ME], [THEIRS, OTHER]]) {
    for (const id of ['x1', 'x2']) {
      await pg.query("INSERT INTO iptv_channels (channel_id, source_id, name, stream_url) VALUES ($1, $2, $3, 'http://s.invalid/1')", [id, src, `Provider ${id}`]);
      await pg.query("INSERT INTO iptv_channels_search (channel_id, source_id, user_id, name) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [id, src, user, `Provider ${id}`]);
    }
  }
  await guideRow('Bravo.us2', 'Bravo', 'Entertainment', [{ sourceId: A, id: 'x1' }, { sourceId: B, id: 'x1' }]);
  await guideRow('NHL.us2', 'NHL Network', 'Sports', [{ sourceId: B, id: 'x2' }]);
  await guideRow('AMC+.us2', 'AMC+', 'Movies', [{ sourceId: A, id: 'gone' }, { sourceId: A, id: 'x2' }]);
  await pg.query("INSERT INTO epg_guide_programs (source_id, channel_id, start_time, stop_time, title) VALUES ($1, 'Bravo.us2', now() - interval '30 minutes', now() + interval '30 minutes', 'Top Chef')", [G]);
});
beforeEach(async () => { forget(); await pg.query('DELETE FROM tv_lists WHERE user_id = ANY($1)', [[ME, OTHER]]); });
after(async () => { await cleanup(); await pg.pool.end(); });

const all = ['Bravo.us2', 'NHL.us2', 'AMC+.us2'].map((id) => ({ key: `${G}|${id}` }));
const names = async (list) => (await channels.ofList(await lists.get(ME, list.id))).map((c) => c.name);
const make = async (items = all, opts = {}) => {
  const list = await lists.create(ME, { name: 'Den', ...opts });
  if (items.length) await channels.add(ME, list.id, items);
  return list;
};
const refuses = (work, status) => assert.rejects(work, (e) => e instanceof lists.ListError && e.status === status);

test('two lists have their own logins, and a change to one leaves the other alone', async () => {
  const den = await make();
  const kids = await lists.create(ME, { name: 'Kids', copyFrom: den.id });
  assert.notEqual(den.username, kids.username);
  assert.deepEqual(await names(kids), ['Bravo', 'NHL Network', 'AMC+']);
  const [first] = await channels.ofList(kids);
  await channels.update(ME, kids.id, first.id, { name: 'My Bravo', category: 'Fun' });
  await channels.setCategory(ME, kids.id, { from: 'Sports', to: 'Hockey' });
  await channels.removeMany(ME, kids.id, [(await channels.ofList(kids)).find((c) => c.name === 'AMC+').id]);
  assert.deepEqual(await names(kids), ['NHL Network', 'My Bravo']);
  assert.deepEqual((await channels.ofList(den)).map((c) => [c.name, c.category]), [['Bravo', 'Entertainment'], ['NHL Network', 'Sports'], ['AMC+', 'Movies']]);
  assert.equal((await pg.query("SELECT count(*)::int n FROM iptv_channels WHERE source_id = $1 AND name LIKE 'Provider %'", [A])).rows[0].n, 2, 'the provider\'s own names stay');
});

test('a new order renumbers the channels but keeps the ids TV apps remember', async () => {
  const den = await make();
  const was = await channels.ofList(den);
  await channels.reorder(ME, den.id, [was[2].id, was[0].id]);
  const now = await channels.ofList(den);
  assert.deepEqual(now.map((c) => [c.number, c.id]), [[1, was[2].id], [2, was[0].id], [3, was[1].id]]);
  await channels.removeMany(ME, den.id, [was[2].id]);
  const { ids } = await channels.add(ME, den.id, [all[2]]);
  assert.ok(ids[0] > Math.max(...was.map((c) => c.id)), 'an id is never used again');
});

test('categories stay together, numbers follow, and a moved channel goes last in its new one', async () => {
  const feeds = [{ sourceId: A, id: 'x1' }];
  const den = await make([['a', 'One'], ['b', 'Two'], ['c', 'One'], ['d', 'Two']].map(([name, category]) => ({ name, category, feeds })));
  const show = async () => (await channels.ofList(den)).map((c) => `${c.number}${c.name}:${c.category}`).join(' ');
  assert.equal(await show(), '1a:One 2c:One 3b:Two 4d:Two');
  const id = Object.fromEntries((await channels.ofList(den)).map((c) => [c.name, c.id]));
  await channels.update(ME, den.id, id.a, { category: 'Two' });
  assert.equal(await show(), '1c:One 2b:Two 3d:Two 4a:Two');
  await channels.reorder(ME, den.id, [id.c, id.a, id.b, id.d], { id: id.d, category: 'One' });
  assert.equal(await show(), '1c:One 2d:One 3a:Two 4b:Two');
  await channels.setCategory(ME, den.id, { from: 'One', to: 'First' });
  await channels.removeMany(ME, den.id, [id.c]);
  assert.equal(await show(), '1d:First 2a:Two 3b:Two');
  await channels.setCategory(ME, den.id, { ids: [id.d], to: 'Two' });
  assert.equal(await show(), '1a:Two 2b:Two 3d:Two');
});

test('what can be added, and a channel\'s feeds, count only the list\'s accounts and show no address', async () => {
  const den = await make(all, { sourceIds: [B] });
  const can = await available(await lists.get(ME, den.id));
  assert.deepEqual(can.map((c) => [c.name, c.feed_count, c.now]), [['NHL Network', 1, null], ['Bravo', 1, 'Top Chef'], ['AMC+', 0, null]]);
  const bravo = (await channels.ofList(den)).find((c) => c.name === 'Bravo');
  await channels.update(ME, den.id, bravo.id, { feeds: [{ sourceId: A, id: 'x2' }] });
  const { feeds } = await feedsOf(await lists.get(ME, den.id), bravo.id);
  assert.deepEqual(feeds, [
    { sourceId: A, id: 'x2', name: 'Provider x2', account: 'a', chosen: true, resting: false },
    { sourceId: B, id: 'x1', name: 'Provider x1', account: 'b', chosen: false, resting: false }]);
  await refuses(feedsOf(den, 1), 404);
});

test('adding: Guide channels once, any feed of an account, unknown ones skipped, hundreds at a time', async () => {
  const den = await make([]);
  assert.deepEqual((({ added, skipped }) => ({ added, skipped }))(await channels.add(ME, den.id, [...all, all[0], { key: `${G}|nosuch` }, { name: 'No feed' }])), { added: 3, skipped: 3 });
  const many = Array.from({ length: 500 }, (_, i) => ({ name: `Ch ${i}`, feeds: [{ sourceId: A, id: 'x1' }] }));
  assert.equal((await channels.add(ME, den.id, many)).added, 500);
  const rows = await channels.ofList(den);
  assert.deepEqual([rows.length, rows.at(-1).name, rows.at(-1).number], [503, 'Ch 499', 503]);
});

test('someone else\'s list cannot be read or changed', async () => {
  const den = await make();
  const [c] = await channels.ofList(den);
  await refuses(lists.get(OTHER, den.id), 404);
  await refuses(lists.remove(OTHER, den.id), 404);
  await refuses(channels.add(OTHER, den.id, all), 404);
  await refuses(channels.update(OTHER, den.id, c.id, { name: 'x' }), 404);
  await refuses(channels.reorder(OTHER, den.id, []), 404);
  await refuses(lists.create(OTHER, { name: 'x', copyFrom: den.id }), 404);
  await refuses(lists.create(ME, { name: 'x', sourceIds: [THEIRS] }), 400);
});

test('a login opens its own list only; a new password shuts the old one out', async () => {
  const den = await make();
  assert.equal((await lists.byLogin(den.username, den.password)).id, den.id);
  assert.equal(await lists.byLogin(den.username, 'no'), null);
  assert.equal(await lists.byLogin(['a'], den.password), null);
  const changed = await lists.update(ME, den.id, { newPassword: true });
  assert.equal(await lists.byLogin(den.username, den.password), null);
  assert.equal((await lists.byLogin(den.username, changed.password)).id, den.id);
});

test('feeds: chosen first, then the Guide\'s, gone ones left out, a failed one rests', async () => {
  const den = await make();
  const [bravo, , amc] = await channels.ofList(den);
  const order = async (id, list = den) => (await feedsFor(await lists.get(ME, list.id), id)).feeds.map((f) => [f.sourceId, f.id]);
  assert.deepEqual(await order(bravo.id), [[A, 'x1'], [B, 'x1']]);
  assert.deepEqual(await order(amc.id), [[A, 'x2']], 'the one no longer at the provider is skipped');
  await channels.update(ME, den.id, bravo.id, { feeds: [{ sourceId: B, id: 'x2' }] });
  assert.deepEqual(await order(bravo.id), [[B, 'x2'], [A, 'x1'], [B, 'x1']]);
  rest({ sourceId: B, id: 'x2' });
  assert.deepEqual(await order(bravo.id), [[A, 'x1'], [B, 'x1'], [B, 'x2']]);
  rest({ sourceId: A, id: 'x1' }, { played: true });
  rest({ sourceId: B, id: 'x1' });
  assert.deepEqual((await order(bravo.id))[0], [A, 'x1'], 'with all in trouble, the one that did play');
  await channels.update(ME, den.id, bravo.id, { onlyChosen: true });
  assert.deepEqual(await order(bravo.id), [[B, 'x2']]);
  assert.equal(await feedsFor(den, 1), null, 'a channel of no list');
});

test('feeds never come from an account outside the list, or from another user\'s', async () => {
  const den = await make(all, { sourceIds: [B] });
  const rows = await channels.ofList(await lists.get(ME, den.id));
  assert.deepEqual(rows.map((c) => c.feed_count), [1, 1, 0]);
  assert.deepEqual((await feedsFor(den, rows[0].id)).feeds.map((f) => f.sourceId), [B]);
  await channels.update(ME, den.id, rows[1].id, { feeds: [{ sourceId: THEIRS, id: 'x1' }], onlyChosen: true });
  assert.deepEqual((await feedsFor(den, rows[1].id)).feeds, []);
  assert.equal((await channels.ofList(den))[1].feed_count, 0);
});

test('listings: real ones in real time, a placeholder for the rest', async () => {
  const den = await make();
  const rows = await channels.ofList(den);
  const now = Date.now();
  const programs = await programsFor(rows, now, now + 6 * HOUR);
  const [real] = programs.get(rows[0].id);
  assert.equal(real.title, 'Top Chef');
  assert.ok(Math.abs(real.start.getTime() - (now - HOUR / 2)) < 60e3);
  const filler = programs.get(rows[1].id);
  assert.ok(filler.every((p) => p.placeholder && p.title === 'NHL Network'));
  assert.ok(filler[0].start <= now && filler.at(-1).stop >= now + 6 * HOUR);
});

test('listings also come from the full guide, which keeps its times in UTC', async () => {
  const den = await make([{ name: 'Odd', feeds: [{ sourceId: A, id: 'x1' }], epgSourceId: 'zz_full', epgChannelId: 'odd' }]);
  const start = new Date(Math.floor(Date.now() / 60e3) * 60e3);
  const utc = (d) => d.toISOString().slice(0, 19);
  await pg.query("INSERT INTO epg_sources (id, name) VALUES ('zz_full', 'zz_full')");
  await pg.query("INSERT INTO epg_channels (id, source_id, name) VALUES ('odd', 'zz_full', 'Odd')");
  await pg.query("INSERT INTO epg_programs (id, channel_id, source_id, title, start_time, stop_time) VALUES ('zz_p1', 'odd', 'zz_full', 'Odd show', $1, $2)", [utc(start), utc(new Date(start.getTime() + HOUR))]);
  try {
    const rows = await channels.ofList(den);
    const [p] = (await programsFor(rows, Date.now(), Date.now() + HOUR)).get(rows[0].id);
    assert.deepEqual([p.title, p.start.getTime()], ['Odd show', start.getTime()]);
  } finally {
    await pg.query("DELETE FROM epg_programs WHERE source_id = 'zz_full'");
    await pg.query("DELETE FROM epg_channels WHERE source_id = 'zz_full'");
    await pg.query("DELETE FROM epg_sources WHERE id = 'zz_full'");
  }
});

test('the old login becomes a list: same username and password, Guide channels by name', async () => {
  const match = (id, guide, source, dummy = false) => pg.query('INSERT INTO epg_matches (session_id, user_id, iptv_channel_id, epg_channel_id, iptv_source_id, use_dummy_epg) VALUES ($1, $2, $3, $4, $5, $6)', ['zz_s', ME, id, guide, source, dummy]);
  const file = path.join(os.tmpdir(), `zz_old_${process.pid}.m3u`);
  fs.writeFileSync(file, '#EXTM3U\n#EXTINF:-1 tvg-id="",SLING| AMC + ᴿᴬᵂ\nhttp://x.invalid/api/xtream/stream/lost3?username=u\n');
  await pg.query("INSERT INTO credentials (user_id, session_id, username, password, m3u_file) VALUES ($1, 'zz_s', 'zz_old', 'zz_pw', $2)", [ME, file]);
  await match('lost3', 'dummy_lost3', null, true);      // only the old playlist file knows its name
  await match('lost1', 'NHL.us', null);                 // the Guide has it: its account no longer matters
  await match('x1', 'dummy_x1', A, true);               // its own feed, still there
  await match('lost2', 'Nothing.Like.It', null);        // nowhere to be found
  assert.equal(await hasOldLogin(ME), true);
  const { listId, added, missing } = await bringOver(ME);
  assert.deepEqual([added, missing], [3, ['Nothing Like It']]);
  assert.deepEqual((await names({ id: listId })).sort(), ['AMC+', 'NHL Network', 'Provider x1']);
  assert.equal((await lists.byLogin('zz_old', 'zz_pw')).id, listId);
  assert.equal(await hasOldLogin(ME), false);
  await refuses(bringOver(ME), 409);
  fs.rmSync(file);
});

test('names that mean the same channel, and ones that do not', () => {
  assert.equal(plain('US | AMC+ HD (East)'), plain('AMC+'));
  assert.equal(plain('FX HD (Pacific)'), plain('FX (West)'));
  assert.equal(plain('US| NAT GEO WILD HD'), plain('National Geographic Wild'));
  assert.notEqual(plain('AMC+'), plain('AMC'));
  assert.notEqual(plain('AMC (West)'), plain('AMC'));
  assert.equal(plain('US: History Channel'), plain('History'));
});
