/**
 * Loading a guide writes only what differs, and the sync skips what need not be done: a file with the same
 * contents, the parts of the Guide's copy that did not change. Runs against the test database, the last
 * test with the real worker and a local web server.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const pg = require('../services/postgresService');
const { load } = require('../workers/loadListings');
const { contentHash } = require('../workers/xmltvStream');
const guide = require('../workers/guidePrograms');

const USER = 990970; const ACCOUNT = 990971;
const SRC = 'zz-epgload'; const OTHER = 'zz-epgload2';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epgload-'));
const file = path.join(dir, 'g.xml');
const HOUR = Math.floor(Date.now() / 36e5) * 36e5;
const stamp = (h) => `${new Date(HOUR + h * 36e5).toISOString().replace(/[-:T]|\..*/g, '')} +0000`;
/** shows: [channel, start hour from now, title, extra XML]. */
const xml = (channels, shows, made = '1') => `<?xml version="1.0"?>\n<tv date="${made}">${channels.map(([id, name]) => `<channel id="${id}"><display-name>${name}</display-name></channel>`).join('')}${
  shows.map(([c, h, title, more = '']) => `<programme start="${stamp(h)}" stop="${stamp(h + 1)}" channel="${c}"><title>${title}</title>${more}</programme>`).join('')}</tv>`;
let db; let server; let serving;
const q = async (sql, params) => (await db.query(sql, params)).rows;
const put = (shows, { channels = [['A.us2', 'A'], ['B.us2', 'B']], id = SRC, want = null } = {}) => {
  fs.writeFileSync(file, xml(channels, shows));
  return load(db, { id, name: id, url: `http://${id}.invalid/` }, file, channels.map(([c, name]) => ({ id: c, name, icon: null })), want, () => {});
};
const rows = (id = SRC) => q(`SELECT ctid::text AS at, channel_id AS c, title, description AS d, categories AS cat, extract(epoch FROM start_time AT TIME ZONE 'UTC') * 1000 AS s FROM epg_programs WHERE source_id = $1 ORDER BY 2, 6`, [id]);
const titles = async (id) => (await rows(id)).map((r) => `${r.c} ${Math.round((r.s - HOUR) / 36e5)} ${r.title}`);

async function cleanup() {
  const ids = [SRC, OTHER, ...(await q('SELECT url FROM user_epg_sources WHERE user_id = $1', [USER])).map((r) => crypto.createHash('md5').update(r.url).digest('hex'))];
  for (const id of ids) await q(`DROP TABLE IF EXISTS "epg_programs_p_${id}"`);
  for (const t of ['epg_guide_programs', 'epg_guide_copy_state', 'epg_channels', 'epg_source_state']) await q(`DELETE FROM ${t} WHERE source_id = ANY($1)`, [ids]);
  await q('DELETE FROM epg_sources WHERE id = ANY($1)', [ids]);
  for (const t of ['epg_guide_links', 'epg_guide_channels', 'epg_guide_account_feeds', 'epg_guide_link_state', 'epg_guide_feed_cache', 'user_epg_sources', 'iptv_channels_search', 'iptv_sources']) await q(`DELETE FROM ${t} WHERE user_id = $1`, [USER]);
  await q(`DROP TABLE IF EXISTS iptv_channels_p_${ACCOUNT}`);
  await q('DELETE FROM users WHERE id = $1', [USER]);
  for (const id of ids) fs.rmSync(path.join(__dirname, `../cache/sync/${id}.xmltv`), { force: true });
}
before(async () => {
  db = await pg.pool.connect();
  await q('CREATE TABLE IF NOT EXISTS epg_guide_link_state (user_id integer PRIMARY KEY, inputs text NOT NULL, built_at timestamptz NOT NULL DEFAULT NOW())');
  await cleanup();
  await q(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'epgload', 'epgload@x.invalid', 'x')`, [USER]);
  server = http.createServer((req, res) => res.end(serving)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
});
after(async () => { server.close(); await cleanup().finally(() => db.release()); fs.rmSync(dir, { recursive: true, force: true }); await pg.pool.end(); });

test('the same file again writes nothing; a changed listing is replaced, a new one added, an old one dropped', async () => {
  const shows = [['A.us2', 1, 'One'], ['A.us2', 2, 'Two', '<desc>x</desc><category>News</category>'], ['A.us2', 2, 'Two again'], ['B.us2', 1, 'Bee']];
  assert.deepEqual(await put(shows).then((r) => [r.programs, r.added, r.removed]), [3, 3, 0]);
  const was = await rows();
  assert.deepEqual(await put(shows).then((r) => [r.programs, r.added, r.removed]), [3, 0, 0]);
  assert.deepEqual(await rows(), was, 'not one row was written again');

  const r = await put([['A.us2', 1, 'One, live'], ['A.us2', 2, 'Two', '<desc>x</desc><category>Sports</category>'], ['A.us2', 3, 'Three'], ['A.us2', -9, 'Long over']]);
  assert.deepEqual([r.programs, r.added, r.removed], [3, 3, 3]);
  assert.deepEqual(await titles(), ['A.us2 1 One, live', 'A.us2 2 Two', 'A.us2 3 Three']);
  assert.deepEqual((await rows())[1].cat, ['Sports']);
  assert.equal((await q('SELECT program_count AS n FROM epg_sources WHERE id = $1', [SRC]))[0].n, 3);
});

test('a description that appears counts as a change; a channel that is gone takes its listings along; a failure keeps the old ones', async () => {
  await put([['A.us2', 1, 'One'], ['B.us2', 1, 'Bee']]);
  await put([['A.us2', 1, 'One', '<desc>now known</desc>'], ['B.us2', 1, 'Bee']]);
  assert.equal((await rows())[0].d, 'now known');
  await put([['A.us2', 1, 'One']], { channels: [['A.us2', 'A2']] });
  assert.deepEqual(await q('SELECT id, name FROM epg_channels WHERE source_id = $1', [SRC]), [{ id: 'A.us2', name: 'A2' }]);
  const broken = { query: (sql, p) => (/^INSERT INTO epg_programs/.test(sql) ? Promise.reject(new Error('disk full')) : db.query(sql, p)) };
  fs.writeFileSync(file, xml([['A.us2', 'A']], [['A.us2', 1, 'Other']]));
  await assert.rejects(load(broken, { id: SRC, name: SRC, url: 'http://zz-epgload.invalid/' }, file, [{ id: 'A.us2', name: 'A', icon: null }], null, () => {}), /disk full/);
  assert.deepEqual(await titles(), ['A.us2 1 One']);
});

test('a file is the same when only its header differs', async () => {
  const hash = (shows, made) => { fs.writeFileSync(file, xml([['A', 'A']], shows, made)); return contentHash(file); };
  const [a, b, c] = [await hash([['A', 1, 'x']], '1'), await hash([['A', 1, 'x']], '2'), await hash([['A', 1, 'y']], '2')];
  assert.equal(a, b); assert.notEqual(b, c);
});

test("the Guide's copy: only the sources that need it, only the rows that differ, and never emptied by a source with nothing", async () => {
  const inGuide = (id, channel) => q(`INSERT INTO epg_guide_channels (user_id, epg_source_id, epg_channel_id, name, category, feed_count, feeds) VALUES ($1, $2, $3, 'x', 'x', 1, '[]')`, [USER, id, channel]);
  const mine = async (list) => (await list).filter((id) => [SRC, OTHER].includes(id));
  const copy = async () => (await q('SELECT ctid::text AS at, source_id AS s, title FROM epg_guide_programs WHERE source_id = ANY($1) ORDER BY s, start_time', [[SRC, OTHER]]));
  await put([['A.us2', 1, 'One'], ['A.us2', 2, 'Two'], ['A.us2', 70, 'Far off'], ['B.us2', 1, 'Not in the guide']]); await put([['A.us2', 1, 'Elsewhere']], { id: OTHER });
  await inGuide(SRC, 'A.us2'); await inGuide(OTHER, 'A.us2');
  assert.deepEqual(await mine(guide.staleSources(db)), [SRC, OTHER]);
  await guide.refreshGuidePrograms(db, [SRC, OTHER]);
  assert.deepEqual((await copy()).map((r) => r.title), ['One', 'Two', 'Elsewhere']);
  assert.deepEqual(await mine(guide.staleSources(db)), []);
  assert.deepEqual(await mine(guide.staleSources(db, [OTHER, 'not in the guide'])), [OTHER]);

  const was = await copy();
  await put([['A.us2', 1, 'One'], ['A.us2', 2, 'Two, live']]);
  assert.deepEqual(await guide.refreshGuidePrograms(db, [SRC]).then((r) => [r.added, r.removed]), [1, 1]);
  const now = await copy();
  assert.deepEqual([now[0], now[2]], [was[0], was[2]]); assert.equal(now[1].title, 'Two, live');

  await inGuide(SRC, 'B.us2');
  assert.deepEqual(await mine(guide.staleSources(db)), [SRC], 'its guide channels changed');
  await q("UPDATE epg_guide_copy_state SET copied_to = now() + interval '47 hours' WHERE source_id = $1", [OTHER]);
  assert.deepEqual(await mine(guide.staleSources(db)), [SRC, OTHER], 'its copy runs out');

  await q('DELETE FROM epg_programs WHERE source_id = $1', [SRC]);
  assert.deepEqual((await guide.refreshGuidePrograms(db, [SRC])).kept, [SRC]);
  assert.equal((await copy()).length, 3);
  await q('DELETE FROM epg_guide_channels WHERE user_id = $1 AND epg_source_id = $2', [USER, SRC]);
  await guide.refreshGuidePrograms(db, await guide.staleSources(db));
  assert.deepEqual((await copy()).map((r) => r.title), ['Elsewhere']);
});

test('a guide just added is in the Guide after its own run, also for feeds that match by name only; the same contents again are not loaded', async () => {
  await q(`INSERT INTO iptv_sources (id, user_id, name, type, url, last_refresh_status) VALUES ($1, $2, 'epgload', 'm3u', 'http://10.0.0.1:8080', 'success')`, [ACCOUNT, USER]);
  await pg.saveChannels([{ id: 'e1', name: 'US| ZZTOP HD', group: 'USA', groupTitle: 'USA', url: 'http://10.0.0.1/e1' }], ACCOUNT);
  await q('DELETE FROM channel_search_pending WHERE source_id = $1', [ACCOUNT]); // no app here to work it off, and the sync waits for it
  const url = `http://127.0.0.1:${server.address().port}/g.xml`; const id = crypto.createHash('md5').update(url).digest('hex');
  await q("INSERT INTO user_epg_sources (user_id, name, url, enabled) VALUES ($1, 'zz local', $2, true)", [USER, url]);
  const sync = () => new Promise((resolve, reject) => execFile(process.execPath, [path.join(__dirname, '../workers/epgSync.js'), `--only=${id}`],
    { env: { ...process.env, EPG_SYNC_LOWPRI: '1', EPG_SYNC_NOTIFY: 'false' }, timeout: 60000 }, (err, out, bad) => (err ? reject(new Error(out + bad)) : resolve(out))));
  const loadedAt = async () => (await q('SELECT loaded_at FROM epg_source_state WHERE url = $1', [url]))[0].loaded_at.getTime();
  serving = xml([['ZZTop.us2', 'ZZTop HD']], [['ZZTop.us2', 0, 'Tonight']], '1');
  const said = await sync();
  assert.match(said, /zz local: 1 programmes .*1 new, 0 gone/);
  assert.deepEqual(await q('SELECT title FROM epg_guide_programs WHERE source_id = $1', [id]), [{ title: 'Tonight' }], said);
  assert.equal((await q('SELECT count(*)::int AS n FROM epg_guide_channels WHERE user_id = $1 AND epg_source_id = $2', [USER, id]))[0].n, 1);

  const first = await loadedAt();
  serving = xml([['ZZTop.us2', 'ZZTop HD']], [['ZZTop.us2', 0, 'Tonight']], '2');
  assert.match(await sync(), /No changes/); assert.equal(await loadedAt(), first);
  serving = xml([['ZZTop.us2', 'ZZTop HD']], [['ZZTop.us2', 0, 'Changed']], '3');
  await sync(); assert.ok(await loadedAt() > first);
  assert.deepEqual(await q('SELECT title FROM epg_guide_programs WHERE source_id = $1', [id]), [{ title: 'Changed' }]);
});
