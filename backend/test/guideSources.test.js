/** Guide sources on the EPG page: check, add, turn off, remove (services/guideSources). A made-up website; no sync is started. */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb'); // never the live database
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const zlib = require('zlib');

const started = [];
require('../services/epgSyncService').startSync = (o) => { started.push(o.only || 'all'); }; // before the service takes it
const pg = require('../services/postgresService');
const sources = require('../services/guideSources');
const { enabled, all, idOf } = require('../services/guideSources/catalog');

const ME = 992841, OTHER = 992842, ACCOUNT = 992841;
let base; let server; let BUILT_IN;
const at = (h) => new Date(Date.now() + h * 36e5).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
const GUIDE = `<?xml version="1.0"?><tv><channel id="zzg.one"><display-name>Zed One</display-name></channel><channel id="zzg.two"><display-name>Zed Two</display-name></channel>
<programme start="${at(-1)}" stop="${at(1)}" channel="zzg.one"><title>Now</title></programme><programme start="${at(1)}" stop="${at(30)}" channel="zzg.one"><title>Later</title></programme>
<programme start="${at(-9)}" stop="${at(-8)}" channel="zzg.two"><title>Over</title></programme></tv>`;
const cleanup = async () => {
  await pg.query('DELETE FROM iptv_channels_search WHERE user_id = $1', [ME]);
  await pg.query('DELETE FROM user_epg_sources WHERE user_id = ANY($1)', [[ME, OTHER]]);
  await pg.query('DELETE FROM iptv_sources WHERE id = $1', [ACCOUNT]);
  await pg.query('DELETE FROM users WHERE id = ANY($1)', [[ME, OTHER]]);
  if (BUILT_IN) await pg.query('DELETE FROM epg_source_choices WHERE url = $1', [BUILT_IN.url]);
};
before(async () => {
  await cleanup();
  await pg.query("INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'gsr1', 'gsr1@x.invalid', 'x'), ($2, 'gsr2', 'gsr2@x.invalid', 'x')", [ME, OTHER]);
  await pg.query("INSERT INTO iptv_sources (id, user_id, session_id, name, type, url) VALUES ($1, $2, 'gsr', 'a', 'xtream', 'http://x.invalid')", [ACCOUNT, ME]);
  await pg.query("INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, tvg_id) VALUES ($1, 'xtream_1', $2, 'Zed', 'zzg.one')", [ACCOUNT, ME]);
  server = http.createServer((req, res) => {
    if (req.url.startsWith('/guide')) return res.end(zlib.gzipSync(GUIDE));
    if (req.url === '/page') return res.end('<html>hello</html>');
    res.statusCode = 404; return res.end();
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
  BUILT_IN = (await all(pg, ME)).find((s) => s.builtIn && s.enabled);
});
after(async () => { await cleanup(); server.close(); await pg.pool.end(); });

test('checking says what is in a guide and what of it you have; a wrong address is said plainly', async () => {
  const said = await sources.check(ME, `${base}/guide.xml.gz`);
  assert.deepEqual([said.channels, said.withListings, said.programs, said.used, said.added, said.sample], [2, 1, 2, 1, 1, ['Zed One']]);
  await assert.rejects(sources.check(ME, `${base}/gone`), /no file at that address/);
  await assert.rejects(sources.check(ME, `${base}/page`), /isn't a TV guide/);
  await assert.rejects(sources.check(ME, 'file:///etc/passwd'), /http/);
  assert.equal((await sources.list(ME)).some((s) => s.url.startsWith(base)), false, 'nothing was saved');
});

test('your own source is added once, turned off and on, and removed with its listings', async () => {
  const url = `${base}/guide.xml.gz`;
  const { id } = await sources.add(ME, { url, name: 'Zed guide' });
  assert.equal(started.at(-1), id, 'it is loaded at once');
  await assert.rejects(sources.add(ME, { url }), /already have it: Zed guide/);
  assert.ok((await enabled(pg)).some((s) => s.id === id));
  assert.equal((await sources.list(OTHER)).some((s) => s.id === id), false, "another user doesn't see it");
  await assert.rejects(sources.remove(OTHER, id), /not found/);

  await sources.update(ME, id, { enabled: false });
  assert.equal((await enabled(pg)).some((s) => s.id === id), false);
  await sources.update(ME, id, { enabled: true });

  await pg.query("INSERT INTO epg_sources (id, name, url) VALUES ($1, 'z', $2)", [id, url]);
  await pg.query(`CREATE TABLE "epg_programs_p_${id}" PARTITION OF epg_programs FOR VALUES IN ('${id}')`);
  await pg.query("INSERT INTO epg_channels (id, source_id, name) VALUES ('zzg.one', $1, 'Zed One')", [id]);
  await sources.remove(ME, id);
  const { rows } = await pg.query('SELECT (SELECT count(*)::int FROM epg_channels WHERE source_id = $1) AS c, (SELECT count(*)::int FROM epg_sources WHERE id = $1) AS s, to_regclass($2) AS t', [id, `epg_programs_p_${id}`]);
  assert.deepEqual(rows[0], { c: 0, s: 0, t: null });
  assert.equal((await sources.list(ME)).some((s) => s.id === id), false);
});

test('a source one user removes stays for another who has it', async () => {
  const url = `${base}/guide-shared.xml`;
  const { id } = await sources.add(ME, { url });
  await sources.add(OTHER, { url });
  await pg.query("INSERT INTO epg_sources (id, name, url) VALUES ($1, 'z', $2)", [id, url]);
  await sources.remove(ME, id);
  assert.equal((await pg.query('SELECT 1 FROM epg_sources WHERE id = $1', [id])).rows.length, 1);
  assert.ok((await enabled(pg)).some((s) => s.id === id));
  await sources.remove(OTHER, id);
  assert.equal((await pg.query('SELECT 1 FROM epg_sources WHERE id = $1', [id])).rows.length, 0);
});

test('a built-in source can be turned off, removed and put back', async () => {
  const { id, url } = BUILT_IN;
  await sources.update(ME, id, { enabled: false });
  assert.equal((await enabled(pg)).some((s) => s.id === id), false);
  await sources.add(ME, { url });
  assert.ok((await enabled(pg)).some((s) => s.id === id));
  await pg.query('INSERT INTO epg_source_choices (url, enabled, removed) VALUES ($1, true, true) ON CONFLICT (url) DO UPDATE SET enabled = true, removed = true', [url]);
  assert.deepEqual([(await sources.list(ME)).find((s) => s.id === id).removed, (await enabled(pg)).some((s) => s.id === id), idOf(url)], [true, false, id]);
});
