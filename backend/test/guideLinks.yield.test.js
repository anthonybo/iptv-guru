/**
 * The guide-links rebuild gives way to account saves while it reads.
 *
 * 2026-11-03: EPG sync run 125 started its guide-links step a minute before a
 * bulk add. The rebuild read all of the user's feeds in one statement (a seq
 * scan of iptv_channels_search, 3.5M rows), which can't stop: 54 of 64 samples
 * during the add were that SELECT, 38 waiting on disk reads; 3,321-channel
 * saves took 13-18 s (2-3 s on a quiet machine). It was still running 7 minutes
 * later. Now it reads a few blocks at a time and waits between reads
 * (saveYield.channelGate), and the result must not depend on how it was read.
 *
 * Saves now queue an account in channel_search_pending (migration 074) and a
 * job rewrites its iptv_channels_search rows. A rebuild that read while an
 * account was queued would miss its channels and then, with inputs unchanged,
 * not run again for 6 h.
 *
 * Runs against iptvguru_test (skipped without it). Pauses here come from the
 * queue, never from SAVE_LOCK: that lock is database-wide, and other test files
 * running alongside assert on it.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { Client } = require('pg');
const guideLinks = require('../workers/guideLinks');
const saveYield = require('../workers/saveYield');

const USER = 990950;
const [A, B, C, LATE] = [990951, 990952, 990953, 990954];   // LATE: saved, queued, not in the search yet
const SOURCES = [A, B, C, LATE];
const EPG_URL = 'http://epg.guidelinks-yield.invalid/guide.xml';
const EPG = crypto.createHash('md5').update(EPG_URL).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cfg = () => ({
  host: process.env.POSTGRES_HOST || 'localhost', port: parseInt(process.env.POSTGRES_PORT, 10) || 5432,
  database: process.env.POSTGRES_DB, user: process.env.POSTGRES_USER || 'iptvguru', password: process.env.POSTGRES_PASSWORD
});
// These are about reading the channel search; the per-account cache has its own file (guideLinks.cache.test.js).
const fromSearch = (d, u, o) => guideLinks.buildLinks(d, u, { ...o, cached: false });
let admin; let work; let watch;   // fixtures and the "job"; the rebuild; the gate's checks
let available = false;

const LINEUP = [
  ['ESPN.us2', 'ESPN'], ['FoxNewsChannel.us2', 'Fox News Channel'], ['HBO.us2', 'HBO East'],
  ['HBOWest.us2', 'HBO West'], ['CNN.us2', 'CNN'],
  ['KATU-DT.us_locals1', 'KATU-DT'], ['KATU-DT2.us_locals1', 'KATU-DT2'], ['KOIN-DT.us_locals1', 'KOIN-DT'],
];

/** Seeded shuffle, so the heap order is nothing like the primary-key order. */
function shuffle(list, seed = 7) {
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
}

/**
 * A source's feeds: many equal ESPN feeds (ties decided by read order, more
 * than MAX_FEEDS in all), locals by call letters, a tvg-id, a West feed, and
 * rows the SQL filter drops, padded so the table spans many blocks.
 */
function feedsOf(src, { cnn = false } = {}) {
  const pad = 'x'.repeat(180);
  const rows = [];
  const add = (id, name, group, tvg = '') => rows.push([src, `${src}_${id}`, name, `http://10.0.0.${src % 200}/${id}/${pad}`, tvg, group]);
  for (let i = 0; i < 30; i++) add(`e${i}`, i % 6 ? 'US| ESPN HD' : 'US| ESPN FHD', 'USA SPORTS');
  for (let i = 0; i < 3; i++) add(`k${i}`, 'US| ABC KATU PORTLAND', 'US LOCALS');
  add('koin', 'KOIN 6 CBS', 'US LOCALS');
  add('fox', 'US| FOX NEWS CHANNEL', 'USA NEWS');
  add('hbow', 'US| HBO WEST', 'USA MOVIES');
  add('hbo', 'US| HBO', 'USA MOVIES');
  add('tvg', 'Sports Stream 1', 'EVENTS', 'ESPN.us2');
  if (cnn) add('cnn', 'US| CNN HD', 'USA NEWS');
  for (let i = 0; i < 250; i++) add(`uk${i}`, `UK| SKY SPORTS ${i}`, 'UK SPORTS');
  return rows;
}

async function insertFeeds(rows) {
  const col = (i) => rows.map((r) => r[i]);
  await admin.query(
    `INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, stream_url, tvg_id, group_title)
     SELECT s, c, $1, n, u, t, g FROM unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[]) AS x(s, c, n, u, t, g)`,
    [USER, col(0), col(1), col(2), col(3), col(4), col(5)]);
}

const queue = (src) => admin.query('INSERT INTO channel_search_pending (source_id) VALUES ($1) ON CONFLICT (source_id) DO UPDATE SET queued_at = now()', [src]);
const unqueue = (src) => admin.query('DELETE FROM channel_search_pending WHERE source_id = $1', [src]);
/** What the search-queue job does for LATE: write its rows, then take it off the queue. */
async function lateArrives() {
  await insertFeeds(feedsOf(LATE, { cnn: true }));
  await unqueue(LATE);
}
const forgetLate = async () => {
  await unqueue(LATE);
  await admin.query('DELETE FROM iptv_channels_search WHERE source_id = $1', [LATE]);
};
const forgetState = () => admin.query('DELETE FROM epg_guide_link_state WHERE user_id = $1', [USER]);
const cnnLinked = async () => (await admin.query(
  `SELECT count(*)::int AS n FROM epg_guide_links WHERE user_id = $1 AND epg_channel_id = 'CNN.us2' AND iptv_source_id = $2`,
  [USER, LATE])).rows[0].n > 0;

/**
 * The rebuild's connection. Records when each statement started (reads: the
 * feed reads); after(n, fn) runs fn after the n-th feed read, and
 * afterSql(re, fn) after the first statement matching re, before the rebuild
 * gets the result.
 */
function spy(client) {
  const reads = [];
  const log = [];
  const hooks = [];
  const isRead = (sql) => /SELECT source_id, channel_id, name, tvg_id FROM iptv_channels_search/.test(sql);
  return {
    reads,
    started: (re) => log.filter((e) => re.test(e.sql)).map((e) => e.at),
    after(n, fn) { hooks.push({ when: (sql) => isRead(sql) && reads.length === n, fn }); },
    afterSql(re, fn) { hooks.push({ when: (sql) => re.test(sql), fn }); },
    query: async (sql, params) => {
      const e = { sql, at: Date.now() };
      log.push(e);
      if (isRead(sql)) reads.push(e);
      const res = await client.query(sql, params);
      const h = hooks.find((x) => x.when(sql));
      if (h) { hooks.splice(hooks.indexOf(h), 1); await h.fn(); }
      return res;
    }
  };
}

/**
 * fn queues account A, and takes it off ms later; t.cleared is when (0 until
 * then). Each test waits for its timers to finish, so none fires in the next.
 */
const timers = [];
function queueFor(ms) {
  const t = { cleared: 0 };
  return {
    t,
    fn: async () => {
      await queue(A);
      timers.push(new Promise((r) => setTimeout(() => { t.cleared = Date.now(); unqueue(A).then(r, r); }, ms)));
    }
  };
}

// maxSaveWaitMs 0: a save in another test file is given up on at once, so
// only this file's queue rows pause these rebuilds. maxQueueWaitMs: a queue
// row left by a failed test fails the next one instead of hanging it.
const gate = (opts = {}) => saveYield.channelGate(watch, USER, { pollMs: 20, maxSaveWaitMs: 0, maxQueueWaitMs: 10000, ...opts });

/**
 * Deleting the accounts cascades into every iptv_channels partition, which can
 * deadlock with another test file attaching a partition (channelSave): retried.
 */
async function cleanup() {
  const steps = [
    ['DELETE FROM channel_search_pending WHERE source_id = ANY($1)', [SOURCES]],
    ['DELETE FROM iptv_channels_search WHERE source_id = ANY($1)', [SOURCES]],
    ['DELETE FROM epg_guide_links WHERE user_id = $1', [USER]],
    ['DELETE FROM epg_guide_channels WHERE user_id = $1', [USER]],
    ['DELETE FROM epg_guide_account_feeds WHERE user_id = $1', [USER]],
    ['DELETE FROM epg_guide_link_state WHERE user_id = $1', [USER]],
    ['DELETE FROM epg_channels WHERE source_id = $1', [EPG]],
    ['DELETE FROM epg_sources WHERE id = $1', [EPG]],
    ['DELETE FROM user_epg_sources WHERE user_id = $1', [USER]],
    ['DELETE FROM iptv_sources WHERE id = ANY($1)', [SOURCES]],
    ['DELETE FROM users WHERE id = $1', [USER]],
  ];
  for (const [sql, params] of steps) {
    for (let attempt = 1; ; attempt++) {
      try { await admin.query(sql, params); break; } catch (e) {
        if (e.code !== '40P01' || attempt >= 5) throw e;
        await sleep(200 * attempt);
      }
    }
  }
}

before(async () => {
  try {
    admin = new Client(cfg()); await admin.connect();
    const db = (await admin.query('SELECT current_database() AS d')).rows[0].d;
    assert.strictEqual(db, require('./helpers/testDb'), 'refusing to run against a non-test database');
    work = new Client(cfg()); await work.connect();
    watch = new Client(cfg()); await watch.connect();
    available = true;
  } catch (e) {
    console.warn(`\n  SKIPPED: ${e.message}\n`);
    return;
  }
  // Migration 074's table; the state table buildLinksIfChanged creates.
  for (const ddl of [
    `CREATE TABLE IF NOT EXISTS channel_search_pending (
       source_id integer PRIMARY KEY REFERENCES iptv_sources(id) ON DELETE CASCADE,
       queued_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE IF NOT EXISTS epg_guide_link_state (
       user_id integer PRIMARY KEY, inputs text NOT NULL, built_at timestamptz NOT NULL DEFAULT NOW())`
  ]) await admin.query(ddl).catch(async (e) => { if (!/already exists/.test(e.message)) throw e; });
  await cleanup();
  await admin.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'gl-yield', 'gl-yield@x.invalid', 'x')`, [USER]);
  for (const id of SOURCES) {
    await admin.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, last_refresh_status) VALUES ($1, $2, 'gl yield', 'm3u', $3, 'success')`,
      [id, USER, `http://10.0.0.${id % 200}:8080/get.php?u=${id}`]);
  }
  await admin.query(`INSERT INTO user_epg_sources (user_id, name, url, enabled) VALUES ($1, 'gl yield', $2, true)`, [USER, EPG_URL]);
  await admin.query(`INSERT INTO epg_sources (id, name, url) VALUES ($1, 'gl yield', $2)`, [EPG, EPG_URL]);
  await admin.query(
    `INSERT INTO epg_channels (id, source_id, name) SELECT id, $1, name FROM unnest($2::text[], $3::text[]) AS t(id, name)`,
    [EPG, LINEUP.map((l) => l[0]), LINEUP.map((l) => l[1])]);
  await insertFeeds(shuffle([A, B, C].flatMap((s) => feedsOf(s))));
});
after(async () => {
  try {
    if (available) await cleanup();
  } finally {   // an open client keeps the test process alive, and the whole run waits on it
    for (const c of [admin, work, watch]) if (c) await c.end().catch(() => {});
  }
});
const it = (name, fn) => test(name, async (t) => {
  if (!available) return t.skip('no iptvguru_test database');
  try { await fn(t); } finally { await Promise.all(timers.splice(0)); await forgetLate(); await unqueue(A); }
});

/** Everything the rebuild wrote for USER, in key order. */
async function written() {
  const links = (await admin.query(
    `SELECT epg_source_id, epg_channel_id, iptv_source_id, iptv_channel_id, method, score FROM epg_guide_links
      WHERE user_id = $1 ORDER BY 1, 2, 3, 4`, [USER])).rows;
  const channels = (await admin.query(
    `SELECT epg_source_id, epg_channel_id, name, category, state, places, logo, station_id, feed_count, feeds FROM epg_guide_channels
      WHERE user_id = $1 ORDER BY 1, 2`, [USER])).rows;
  return { links, channels };
}

it('reads the feeds a few blocks at a time, in the order the single statement returned them', async () => {
  // The statement the rebuild used before (one seq scan of the table).
  const before = (await admin.query(
    `SELECT source_id, channel_id, name, tvg_id FROM iptv_channels_search
      WHERE user_id = $1
        AND (tvg_id ~ $2
             OR name ~* '^[^a-z0-9]*(us|usa)([^a-z]|$)'
             OR group_title ~* '(^|[^a-z])(us|usa|united states|locals?)([^a-z]|$)')`,
    [USER, '\\.(us2|us_locals1)$'])).rows;
  const db = spy(work);
  const now = await guideLinks.readFeeds(db, USER, { pause: async () => {}, readBlocks: 2 });
  assert.ok(db.reads.length > 10, `read in parts: ${db.reads.length}`);
  assert.strictEqual(now.length, 3 * 38, 'every US-looking feed of the three accounts');
  assert.deepStrictEqual(now, before);
  const byKey = [...before].sort((x, y) => x.source_id - y.source_id || (x.channel_id < y.channel_id ? -1 : 1));
  assert.notDeepStrictEqual(before, byKey, 'the fixture is not in key order, so the order above was tested');
});

it('the links are the same however many parts the read takes', async () => {
  await guideLinks.buildLinks(work, USER, { sourceIds: [EPG], cached: false, readBlocks: 1e6 });
  const once = await written();
  await guideLinks.buildLinks(work, USER, { sourceIds: [EPG], cached: false, readBlocks: 3 });
  const parts = await written();
  assert.ok(once.links.length >= 60, `enough links for ties to matter: ${once.links.length}`);
  assert.deepStrictEqual(parts, once);
});

it('writes down every channel each account carries', async () => {
  await guideLinks.buildLinks(work, USER, { sourceIds: [EPG], cached: false, readBlocks: 1e6 });
  const { rows: links } = await admin.query(`SELECT DISTINCT iptv_source_id AS s, epg_source_id || '|' || epg_channel_id AS k FROM epg_guide_links WHERE user_id = $1`, [USER]);
  const { rows } = await admin.query('SELECT iptv_source_id AS s, feeds FROM epg_guide_account_feeds WHERE user_id = $1', [USER]);
  const has = new Set(rows.flatMap((r) => Object.keys(r.feeds).map((k) => `${r.s} ${k}`)));
  assert.ok(links.length >= 10, `${links.length}`);
  assert.deepStrictEqual(links.filter((l) => !has.has(`${l.s} ${l.k}`)), []);
  assert.ok(rows.every((r) => Object.values(r.feeds).every((ids) => ids.length >= 1 && ids.length <= 5)));
});

it('stops between reads while one of the user\'s accounts is queued for the channel search, and goes on after', async () => {
  const db = spy(work);
  const q = queueFor(400);
  db.after(1, q.fn);
  const g = gate();
  const r = await guideLinks.buildLinks(db, USER, { sourceIds: [EPG], cached: false, readBlocks: 2, pause: g.wait });
  const done = Date.now();
  const { cleared } = q.t;
  assert.ok(cleared > 0 && done >= cleared, 'the rebuild finished only after the account left the queue');
  assert.ok(db.reads.length > 10, `read in parts: ${db.reads.length}`);
  assert.deepStrictEqual(db.reads.slice(1).filter((x) => x.at < cleared), [], 'nothing read while the account was queued');
  assert.ok(g.stats.queueMs >= 300 && g.stats.pauses === 1, JSON.stringify(g.stats));
  assert.strictEqual(r.candidates, 3 * 38);
});

it('also waits before looking up the feeds\' details, and before writing', async () => {
  const DETAILS = /JOIN iptv_channels_search s ON s.source_id = w.source_id/;
  const one = spy(work);   // queued just after the (single) read: the details lookup waits
  const q1 = queueFor(300);
  one.after(1, q1.fn);
  await guideLinks.buildLinks(one, USER, { sourceIds: [EPG], cached: false, readBlocks: 1e6, pause: gate().wait });
  assert.ok(q1.t.cleared > 0, 'queued and cleared');
  assert.ok(one.started(DETAILS).every((at) => at >= q1.t.cleared), 'details looked up only after the queue emptied');

  const two = spy(work);   // queued during the details lookup: the write waits
  const q2 = queueFor(300);
  two.afterSql(DETAILS, q2.fn);
  await guideLinks.buildLinks(two, USER, { sourceIds: [EPG], cached: false, readBlocks: 1e6, pause: gate().wait });
  const [begin] = two.started(/^BEGIN$/);
  assert.ok(q2.t.cleared > 0 && begin >= q2.t.cleared, 'the write started only after the queue emptied');
});

it('waits before reading while an account is queued, so the channels it brings are linked', async () => {
  await forgetLate();
  await queue(LATE);   // saved; the job hasn't written its search rows yet
  const db = spy(work);
  const run = guideLinks.buildLinksIfChanged(db, USER, { build: fromSearch, force: true, gate: gate() });
  await sleep(300);
  assert.strictEqual(db.reads.length, 0, 'nothing read while the account is queued');
  await lateArrives();
  const r = await run;
  assert.ok(r.paused.queue > 0, JSON.stringify(r.paused)); // how long depends on when the job got going
  assert.ok(await cnnLinked(), 'CNN, which only the late account carries, is linked');
  await forgetLate();
});

it('a rebuild that read while an account was still queued is done again once the queue empties', async () => {
  await forgetLate();
  await forgetState();
  await queue(LATE);
  const gaveUp = [];
  const patient = () => gate({ maxQueueWaitMs: 100, onGiveUp: (why) => gaveUp.push(why) });
  const first = await guideLinks.buildLinksIfChanged(work, USER, { build: fromSearch, gate: patient() });
  assert.ok(!first.skipped);
  assert.deepStrictEqual(gaveUp, ['queue'], 'stopped waiting after maxQueueWaitMs');
  assert.ok(!await cnnLinked(), 'built without the queued account');
  assert.deepStrictEqual(await guideLinks.buildLinksIfChanged(work, USER, { build: fromSearch, gate: patient() }), { skipped: true },
    'queue unchanged: not rebuilt, and not waited for again');
  await lateArrives();
  const third = await guideLinks.buildLinksIfChanged(work, USER, { build: fromSearch, gate: patient() });
  assert.ok(!third.skipped, 'the queue emptied: rebuilt');
  assert.ok(await cnnLinked(), 'and now the late account is linked');
  await forgetLate();
});

it('with nothing queued the inputs read as they did before the queue existed', async () => {
  const inputs = await guideLinks.linkInputs(work, USER, [EPG]);
  assert.match(inputs, /^v\d+:[0-9a-f]{32}:[0-9a-f]{32}$/);
});

it('a pause once reading had started makes the next sync rebuild', async () => {
  await forgetState();
  const db = spy(work);
  db.after(2, queueFor(100).fn);
  const inParts = (d, u, o) => guideLinks.buildLinks(d, u, { ...o, cached: false, readBlocks: 2 });
  const r = await guideLinks.buildLinksIfChanged(db, USER, { gate: gate(), build: inParts });
  assert.ok(db.reads.length > 2, `read in parts: ${db.reads.length}`);
  assert.ok(r.paused.redo, JSON.stringify(r.paused));
  const again = await guideLinks.buildLinksIfChanged(work, USER, { build: fromSearch, gate: gate() });
  assert.ok(!again.skipped, 'rows may have moved under the first build: built again');
  assert.deepStrictEqual(await guideLinks.buildLinksIfChanged(work, USER, { build: fromSearch, gate: gate() }), { skipped: true },
    'and then left alone');
});
