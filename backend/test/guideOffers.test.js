/** The guides that can be added (workers/guideCatalog.js) and the logos shown for those in use (workers/guideLogos.js). */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb'); // never the live database
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const { Readable } = require('stream');
const zlib = require('zlib');
require('../services/epgSyncService').startSync = () => {};
const pg = require('../services/postgresService');
const sources = require('../services/guideSources');
const { offered, enabled } = require('../services/guideSources/catalog');
const { refresh } = require('../workers/guideCatalog');
const { logosOf, pick, isLight } = require('../workers/guideLogos');
const { readChannels } = require('../workers/xmltvStream');

const ME = 992851, ACCOUNT = 992851;
const cleanup = async () => {
  await pg.query('DELETE FROM iptv_channels_search WHERE user_id = $1', [ME]);
  await pg.query('DELETE FROM user_epg_sources WHERE user_id = $1', [ME]);
  await pg.query('DELETE FROM iptv_sources WHERE id = $1', [ACCOUNT]);
  await pg.query('DELETE FROM users WHERE id = $1', [ME]);
  await pg.query('DELETE FROM guide_catalog_state');
};
before(async () => {
  await cleanup();
  await pg.query("INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'gof1', 'gof1@x.invalid', 'x')", [ME]);
  await pg.query("INSERT INTO iptv_sources (id, user_id, session_id, name, type, url) VALUES ($1, $2, 'gof', 'a', 'xtream', 'http://x.invalid')", [ACCOUNT, ME]);
  await pg.query("INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, tvg_id) VALUES ($1, 'x1', $2, 'Zed', 'zzo.one'), ($1, 'x2', $2, 'Zed 2', 'zzo.one'), ($1, 'x3', $2, 'Yes', 'zzo.two')", [ACCOUNT, ME]);
});
after(async () => { await cleanup(); await pg.pool.end(); });

const listing = (id) => `<programme start="20260101000000 +0000" stop="20260101010000 +0000" channel="${id}"><title>T</title><icon src="http://x.invalid/p.png"/></programme>`;
const channel = (id) => `<channel id="${id}"><display-name>${id.toUpperCase()}</display-name><icon src="http://x.invalid/${id}.png"/></channel>`;

test('channels are all found when a guide puts each one right before its listings, and a long run of listings ends the list', async () => {
  const mixed = `<tv>${['a', 'b', 'c'].map((id) => channel(id) + listing(id).repeat(400)).join('')}</tv>`;
  for (const body of [zlib.gzipSync(mixed), Buffer.from(mixed)]) {
    assert.deepEqual((await readChannels(Readable.from([body.subarray(0, 40), body.subarray(40)], { objectMode: false }))).map((c) => [c.id, c.name, c.icon]),
      [['a', 'A', 'http://x.invalid/a.png'], ['b', 'B', 'http://x.invalid/b.png'], ['c', 'C', 'http://x.invalid/c.png']]);
  }
  let sent = 0;
  const endless = Readable.from((function* go() { yield Buffer.from(`<tv>${channel('a')}`); while (sent < 1e6) { sent += 100; yield Buffer.from(listing('a').repeat(100)); } }()), { objectMode: false });
  assert.equal((await readChannels(endless)).length, 1);
  assert.ok(sent < 20000, `read ${sent} listings`);
});

test('a guide on offer says how many of your channels it would add; one in use is not offered; a failure keeps the last numbers', async () => {
  const [first, second] = offered();
  const using = (await enabled(pg)).map((s) => s.url);
  const asked = [];
  const read = async (url) => { asked.push(url); if (url === second.url) throw new Error('HTTP 500'); return { ids: url === first.url ? ['zzo.one', 'zzo.two', 'zzo.none'] : ['nobody'], bytes: 5e6 }; };
  await refresh(pg, { read });
  assert.equal(asked.some((u) => using.includes(u)), false);
  const [top] = await sources.options(ME);
  assert.deepEqual([top.url, top.channels, top.adds, top.bytes], [first.url, 3, 2, 5e6]);
  assert.equal(await refresh(pg, { read }), 0, 'not again within a week');
  await refresh(pg, { every: true, read: async () => { throw new Error('HTTP 500'); } });
  assert.equal((await sources.options(ME))[0].adds, 2);

  await sources.add(ME, { url: first.url });
  assert.equal((await sources.options(ME)).some((o) => o.url === first.url), false);
  const mine = (await sources.list(ME)).find((s) => s.url === first.url);
  assert.deepEqual([mine.title, mine.country], [first.title, first.country ?? null]);
  await sources.update(ME, mine.id, { enabled: false });
  assert.equal((await sources.options(ME)).some((o) => o.url === first.url), false, 'turned off by hand: it stays with your guides');
  await sources.remove(ME, mine.id);
  assert.equal((await sources.options(ME))[0].url, first.url, 'removed: on offer again');
});

test('logos: the most carried first, regional copies once, light artwork marked, broken ones left out', async () => {
  const c = (id, name, icon = `http://x.invalid/${id}.png`) => ({ id, name, icon });
  const all = [c('few', 'Few'), c('e', 'HBO East HD'), c('w', 'HBO West HD'), c('none', 'None', null), c('dead', 'Dead'), c('same', 'Other', 'http://x.invalid/few.png')];
  const feeds = new Map([['e', 9], ['w', 8], ['few', 2], ['dead', 5]]);
  assert.deepEqual(pick(all, feeds).map((x) => x.id), ['e', 'dead', 'few']);
  const logos = await logosOf(all, feeds, { looks: async (u) => (/dead/.test(u) ? null : /\/e\./.test(u)) });
  assert.deepEqual(logos, [{ name: 'HBO East HD', src: 'http://x.invalid/e.png', light: true }, { name: 'Few', src: 'http://x.invalid/few.png', light: false }]);
  const art = (colour) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=${colour}:s=20x20,format=rgba,pad=60:60:20:20:color=black@0`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1']);
  assert.equal(await isLight(art('white')), true);
  assert.equal(await isLight(art('navy')), false);
  assert.equal(await isLight(Buffer.from('<html>')), null);
});
