/** The Storage page (services/storage): what counts as left over, what is never touched, and who may see it. */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb'); // never the live database
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const storage = require('../services/storage');
const leftovers = require('../services/storage/leftovers');

const ME = 1, OTHER = 994402; // the page is for the lowest login with accounts
const FULL = 994401, EMPTY = 994402, GONE = 994403;
const G = { over: 'zzstorover', current: 'zzstorcurrent', recent: 'zzstorrecent' };
let madeMe = false;
const tables = [...[FULL, EMPTY, GONE].map((id) => `iptv_channels_p_${id}`), ...Object.values(G).map((id) => `epg_programs_p_${id}`)];
const cleanup = async () => {
  for (const t of tables) await pg.query(`DROP TABLE IF EXISTS "${t}"`);
  await pg.query('DELETE FROM epg_sources WHERE id = ANY($1)', [Object.values(G)]);
  await pg.query('DELETE FROM iptv_sources WHERE id = ANY($1)', [[FULL, EMPTY, GONE]]);
  await pg.query('DELETE FROM storage_cleanups');
  await pg.query('DELETE FROM storage_settings');
  await pg.query('DELETE FROM users WHERE id = $1', [OTHER]);
};
const exists = async (t) => (await pg.query('SELECT to_regclass($1) IS NOT NULL AS yes', [t])).rows[0].yes;
const mine = (found) => found.filter((f) => tables.includes(f.table)).map((f) => `${f.kind} ${f.table.replace(/.*_p_/, '')}`).sort();

before(async () => {
  await cleanup();
  if (!(await pg.query('SELECT 1 FROM users WHERE id = $1', [ME])).rows.length) { madeMe = true; await pg.query("INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'sto1', 'sto1@x.invalid', 'x')", [ME]); }
  await pg.query("INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'sto2', 'sto2@x.invalid', 'x')", [OTHER]);
  for (const id of [FULL, EMPTY, GONE]) {
    if (id !== GONE) await pg.query("INSERT INTO iptv_sources (id, user_id, session_id, name, type, url) VALUES ($1, $2, 'sto', 'a', 'xtream', 'http://zzz.invalid:8080/x')", [id, ME]);
    await pg.query(`CREATE TABLE iptv_channels_p_${id} PARTITION OF iptv_channels FOR VALUES IN (${id})`);
  }
  // As a full account leaves it: the rows gone, the room they took not.
  await pg.query('ALTER TABLE iptv_channels DISABLE TRIGGER USER');
  try {
    await pg.query("INSERT INTO iptv_channels (source_id, channel_id, name) SELECT $1, 'xtream_' || n, repeat('Zed ' || n, 12) FROM generate_series(1, 9000) n", [EMPTY]);
    await pg.query("INSERT INTO iptv_channels (source_id, channel_id, name) VALUES ($1, 'xtream_1', 'Zed')", [FULL]);
  } finally { await pg.query('ALTER TABLE iptv_channels ENABLE TRIGGER USER'); }
  await pg.query(`DELETE FROM iptv_channels_p_${EMPTY}`);
  const guide = async (id, updated, stops) => {
    await pg.query(`INSERT INTO epg_sources (id, name, url, last_updated) VALUES ($1::text, $1::text, $3, now() - $2::interval)`, [id, updated, `http://zzz.invalid/${id}`]);
    await pg.query(`CREATE TABLE "epg_programs_p_${id}" PARTITION OF epg_programs FOR VALUES IN ('${id}')`);
    await pg.query('INSERT INTO epg_channels (id, source_id, name) VALUES ($1::text, $1::text, $1::text)', [id]);
    await pg.query(`INSERT INTO epg_programs (id, channel_id, source_id, title, start_time, stop_time) VALUES ($1::text, $1::text, $1::text, 't', now() - interval '60 days', now() + $2::interval)`, [id, stops]);
  };
  await guide(G.over, '40 days', '-30 days');
  await guide(G.current, '40 days', '2 days');
  await guide(G.recent, '1 day', '-1 hour');
});
after(async () => { await cleanup(); storage.forget(); if (madeMe) await pg.query('DELETE FROM users WHERE id = $1', [ME]); await pg.pool.end(); });

const LEFT = [`empty ${EMPTY}`, `guide ${G.over}`, `removed ${GONE}`].sort();

test('left over: a removed account, an emptied one, and a guide long over; never one with channels, listings to come, or loaded this week', async () => {
  assert.deepEqual(mine(await leftovers.find(pg)), LEFT);
});

test('the page adds up, names servers and not logins, and is only for the owner', async () => {
  storage.forget();
  const v = await storage.view(ME);
  assert.equal(v.bytes, v.kinds.reduce((n, k) => n + k.kids.reduce((m, c) => m + c.bytes, 0), 0));
  const channels = v.kinds.find((k) => k.id === 'channels');
  const server = channels.kids.find((k) => k.name === 'zzz.invalid');
  assert.equal(server.accounts, 2);
  assert.ok(server.freeable > 1e6);
  assert.ok(channels.kids.find((k) => k.name === 'Accounts you removed').accounts >= 1);
  assert.ok(v.disk.bytes > v.disk.free && v.database.bytes > 0 && v.folder.bytes > 0);
  await assert.rejects(storage.view(OTHER), { status: 403 });
  await assert.rejects(storage.clean(OTHER), { status: 403 });
  await assert.rejects(storage.setAuto(OTHER, false), { status: 403 });
});

test('older numbers are shown at once while it counts again', async (t) => {
  const old = await storage.view(ME);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3600e3 });
  const query = pg.query;
  t.mock.method(pg, 'query', async (sql, p) => { if (/pg_database_size\(current_database/.test(sql)) await new Promise((r) => { setTimeout(r, 300); }); return query(sql, p); });
  const now = await storage.view(ME);
  assert.equal(now.counting, true);
  assert.equal(now.bytes, old.bytes);
  await new Promise((r) => { setTimeout(r, 1500); });
  assert.equal((await storage.view(ME)).counting, false);
});

test('cleaning up takes only what is left over; a table in use is left for next time', async () => {
  // An account being imported right now holds its table.
  const importing = await pg.pool.connect();
  await importing.query('BEGIN');
  await importing.query(`LOCK TABLE ONLY iptv_channels_p_${EMPTY} IN ROW EXCLUSIVE MODE`);
  const first = await leftovers.clean(pg, pg.transaction);
  await importing.query('ROLLBACK'); importing.release();
  assert.equal(first.busy, 1);
  assert.equal(await exists(`iptv_channels_p_${GONE}`), false);
  assert.equal(await exists(`epg_programs_p_${G.over}`), false);
  assert.deepEqual(mine(await leftovers.find(pg)), [`empty ${EMPTY}`]);

  // One whose import ends while the cleanup waits for it: its channels stay.
  const ending = await pg.pool.connect();
  await ending.query('BEGIN');
  await ending.query("INSERT INTO iptv_channels (source_id, channel_id, name) VALUES ($1, 'xtream_9', 'Just in')", [EMPTY]);
  const done = new Promise((r) => { setTimeout(() => ending.query('COMMIT').then(r), 500); });
  const [during] = await Promise.all([leftovers.clean(pg, pg.transaction), done]);
  ending.release();
  assert.equal(during.freed, 0);
  assert.equal((await pg.query(`SELECT count(*)::int AS n FROM iptv_channels_p_${EMPTY}`)).rows[0].n, 1);
  await pg.query(`DELETE FROM iptv_channels_p_${EMPTY}`);

  const second = await leftovers.clean(pg, pg.transaction, { byHand: true });
  assert.ok(second.freed > 1e6);
  assert.deepEqual(mine(await leftovers.find(pg)), []);
  assert.equal((await pg.query(`SELECT count(*)::int AS n FROM iptv_channels_p_${FULL}`)).rows[0].n, 1);
  for (const t of [`iptv_channels_p_${EMPTY}`, `epg_programs_p_${G.current}`, `epg_programs_p_${G.recent}`]) assert.equal(await exists(t), true);
  storage.forget();
  const { clean } = await storage.view(ME);
  assert.equal(clean.history[0].byHand, true);
  assert.equal(clean.history[1].byHand, false);
});

test('what was found is looked at again before it goes', async () => {
  await assert.rejects(pg.transaction((c) => leftovers.find(c).then(() => { throw new Error('undo'); })), /undo/);
  // The account has channels again since it was found.
  const { freed } = await leftovers.clean({ query: async (sql, p) => (/pg_inherits/.test(sql) && /iptv_channels/.test(sql) ? { rows: [{ table: `iptv_channels_p_${FULL}`, id: FULL, bytes: 9e6, channels: 0, exists: false }] } : /pg_inherits/.test(sql) ? { rows: [] } : pg.query(sql, p)) }, pg.transaction);
  assert.equal(freed, 0);
  assert.equal(await exists(`iptv_channels_p_${FULL}`), true);
});

test('cleaning up by itself can be switched off', async () => {
  assert.equal(await leftovers.isAuto(pg), true);
  await storage.setAuto(ME, false);
  assert.equal(await leftovers.isAuto(pg), false);
});
