/**
 * The VOD refresh pipeline: what decides whether the browse catalog is rebuilt, and
 * whether a partial (incremental) rebuild gives exactly the catalog a full one does.
 *
 * Why it matters: a refresh of one account used to rebuild the whole catalog (156k
 * movies / 63k series, 5-12 minutes of disk churn) even when nothing changed, and the
 * laptop lagged through every refresh. The fixes are only safe if
 *   - unchanged refreshes really are detected as unchanged (and changed ones as changed),
 *   - an incremental rebuild leaves the catalog identical to a full rebuild.
 *
 * These run against a real Postgres database, iptvguru_test (the live schema, no data;
 * create it with scripts/test-db-setup.sh). Without it they are skipped, loudly.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb'); // .env must not point the tests at live data

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

// The ingest pauses the TMDB enrichment worker; the real module starts timers.
require.cache[require.resolve('../services/tmdbEnrichmentService')] = {
  id: 'tmdb-stub', filename: 'tmdb-stub', loaded: true, exports: { pause: () => () => {} },
};

const pg = require('../services/postgresService');
const vodCatalog = require('../services/vodCatalogService');
const xtreamVod = require('../services/xtreamVodService');
const vodIngest = require('../services/vodIngestService');
const bundledEpg = require('../services/bundledEpgService');
const epgParser = require('../services/epgParserService');
const { changeTracker } = require('../services/sourceRefreshJobs')._test;

let available = false;
let userId;
const q = (sql, args) => pg.query(sql, args);

before(async () => {
  try {
    const db = (await q('SELECT current_database() AS d')).rows[0].d;
    assert.strictEqual(db, require('./helpers/testDb'), 'refusing to run against a non-test database');
    await q('SELECT source_ids FROM vod_catalog_movies LIMIT 0');
    available = true;
  } catch (e) {
    console.warn(`\n  SKIPPED: VOD catalog tests need the iptvguru_test database (${e.message}).` +
      `\n  Create it: ${path.join('backend', 'scripts', 'test-db-setup.sh')}\n`);
    return;
  }
  const u = await q(`INSERT INTO users (email, password_hash, username) VALUES ($1, 'x', $1) RETURNING id`, [`vodtest-${Date.now()}@test`]);
  userId = u.rows[0].id;
});

after(async () => {
  if (available && userId) {
    await q('DELETE FROM vod_catalog_movies WHERE user_id = $1', [userId]);
    await q('DELETE FROM vod_catalog_series WHERE user_id = $1', [userId]);
    await q('DELETE FROM vod_catalog_meta WHERE user_id = $1', [userId]);
    await q('DELETE FROM users WHERE id = $1', [userId]); // cascades to sources and their rows
  }
  await pg.pool.end();
});

const it = (name, fn) => test(name, async (t) => { if (!available) return t.skip('no iptvguru_test database'); await fn(t); });

async function source(name, extra = {}) {
  const r = await q(
    `INSERT INTO iptv_sources (user_id, name, type, url, username, password, exp_date, last_refresh_status, failure_count)
     VALUES ($1, $2, 'xtream', 'http://test.invalid:8080', $2, 'p', $3, $4, $5) RETURNING id`,
    [userId, name, extra.exp_date ?? null, extra.status ?? 'success', extra.failures ?? 0]);
  return r.rows[0].id;
}
async function canonMovie(title, genres = []) {
  return (await q('INSERT INTO movies (title, genres) VALUES ($1, $2) RETURNING id', [title, genres])).rows[0].id;
}
async function stream(sourceId, providerId, name, movieId = null) {
  await q(`INSERT INTO movie_streams (source_id, provider_stream_id, provider_name, movie_id, added_at)
           VALUES ($1, $2, $3, $4, NOW())`, [sourceId, providerId, name, movieId]);
}
/** The whole catalog, in a stable order, every column that browse shows. */
async function catalog() {
  return (await q(
    `SELECT dedup_key, movie_id, title, poster_url, rating, enriched, genres, source_count, max_added_at,
            (SELECT array_agg(x ORDER BY x) FROM unnest(source_ids) x) AS source_ids
       FROM vod_catalog_movies WHERE user_id = $1 ORDER BY dedup_key`, [userId])).rows;
}
const xminOf = async (title) => (await q(
  'SELECT xmin::text AS x FROM vod_catalog_movies WHERE user_id = $1 AND title = $2', [userId, title])).rows[0]?.x;

// ── Incremental rebuild == full rebuild ───────────────────────────────────

it('an incremental rebuild leaves the catalog exactly as a full rebuild would', async () => {
  const A = await source('A');
  const B = await source('B');
  const X = await source('expired', { exp_date: '1000000000' }); // 2001: not playable
  const alpha = await canonMovie('Alpha', ['Action']);
  const beta = await canonMovie('Beta', ['Drama']);
  await stream(A, 'a1', 'Alpha (2020)', alpha);
  await stream(A, 'a2', 'Gamma');
  await stream(A, 'a3', 'Delta');
  await stream(B, 'b1', 'ALPHA', alpha);
  await stream(B, 'b2', 'gamma ');        // same title as A's "Gamma" once trimmed and lowercased
  await stream(B, 'b3', 'Beta', beta);
  await stream(B, 'b4', 'Zeta');          // only on B: untouched by a change to A
  await stream(X, 'x1', 'Beta', beta);    // an expired account's copy never counts

  await vodCatalog.refresh(userId, 'movie');
  const first = await catalog();
  const byTitle = Object.fromEntries(first.map((r) => [r.title, r]));
  assert.deepStrictEqual(Object.keys(byTitle).sort(), ['Alpha', 'Beta', 'Delta', 'Gamma', 'Zeta']);
  assert.strictEqual(byTitle.Alpha.source_count, 2);
  assert.deepStrictEqual(byTitle.Alpha.source_ids, [A, B]);
  assert.strictEqual(byTitle.Gamma.source_count, 2, 'A and B copies of Gamma are one title');
  assert.deepStrictEqual(byTitle.Beta.source_ids, [B], 'the expired account is left out');

  // Account A refreshes: Delta is gone, Gamma is renamed Epsilon, and it now carries Beta.
  await q(`DELETE FROM movie_streams WHERE source_id = $1 AND provider_stream_id = 'a3'`, [A]);
  await q(`UPDATE movie_streams SET provider_name = 'Epsilon' WHERE source_id = $1 AND provider_stream_id = 'a2'`, [A]);
  await stream(A, 'a4', 'Beta', beta);
  const zetaBefore = await xminOf('Zeta');

  await vodCatalog.refresh(userId, 'movie', { sourceIds: [A] });
  const incremental = await catalog();
  assert.strictEqual(await xminOf('Zeta'), zetaBefore, 'a title only on B must not be rewritten (proves the rebuild was partial)');
  const meta = (await q(`SELECT row_count FROM vod_catalog_meta WHERE user_id = $1 AND kind = 'movie'`, [userId])).rows[0];
  assert.strictEqual(meta.row_count, incremental.length, 'row_count follows the incremental change');

  await vodCatalog.refresh(userId, 'movie');
  const full = await catalog();
  assert.deepStrictEqual(incremental, full);

  // Unenriched titles show a provider's own spelling ("gamma "): match them loosely.
  const titles = Object.fromEntries(full.map((r) => [r.title.trim().replace(/^./, (c) => c.toUpperCase()), r]));
  assert.ok(!titles.Delta, 'a title no account carries any more is removed');
  assert.strictEqual(titles.Gamma.source_count, 1, "Gamma is left with B's copy");
  assert.ok(titles.Epsilon, 'the renamed title appears');
  assert.deepStrictEqual(titles.Beta.source_ids, [A, B]);
});

it('without source_ids from a full build first, a source-specific rebuild runs in full', async () => {
  await q(`UPDATE vod_catalog_meta SET incremental_ready = FALSE WHERE user_id = $1 AND kind = 'movie'`, [userId]);
  const zetaBefore = await xminOf('Zeta');
  const B = (await q(`SELECT id FROM iptv_sources WHERE user_id = $1 AND name = 'B'`, [userId])).rows[0].id;
  await vodCatalog.refresh(userId, 'movie', { sourceIds: [B] });
  assert.notStrictEqual(await xminOf('Zeta'), zetaBefore, 'every row rewritten');
  const m = (await q(`SELECT incremental_ready FROM vod_catalog_meta WHERE user_id = $1 AND kind = 'movie'`, [userId])).rows[0];
  assert.strictEqual(m.incremental_ready, true, 'and from then on incremental rebuilds are allowed');
});

// ── Change detection in the ingest ────────────────────────────────────────

it('an ingest reports real row changes, and schedules a rebuild only when there are some', async () => {
  const S = await source('ingest');
  const src = (await q('SELECT * FROM iptv_sources WHERE id = $1', [S])).rows[0];
  let provider = [];
  const item = (id, name, rating = 7) => ({ providerStreamId: id, name, rawName: name, year: null, categoryId: '1',
    containerExtension: 'mp4', addedAt: null, rating, streamIcon: null, raw: { stream_id: id, name } });
  xtreamVod.getVodCategories = async () => [];
  xtreamVod.getVodStreams = async () => provider;
  xtreamVod.getSeriesCategories = async () => [];
  xtreamVod.getSeries = async () => [];
  const scheduled = [];
  const realSchedule = vodCatalog.scheduleRefresh;
  vodCatalog.scheduleRefresh = (uid, kind, delay, ids) => scheduled.push({ kind, ids });
  try {
    const run = async () => { scheduled.length = 0; return vodIngest.ingestVodForSource(src); };

    provider = [item('1', 'One'), item('2', 'Two'), item('3', 'Three')];
    let s = await run();
    assert.strictEqual(s.movieChanges, 3, 'three new titles');
    assert.deepStrictEqual(scheduled.filter((x) => x.kind === 'movie'), [{ kind: 'movie', ids: [S] }], 'rebuild for this account only');

    s = await run();
    assert.strictEqual(s.movieChanges, 0, 'the same list again changes nothing');
    assert.deepStrictEqual(scheduled.filter((x) => x.kind === 'movie'), [], 'so no rebuild');

    provider = [item('1', 'One'), item('2', 'Two', 9), item('3', 'Three')];
    s = await run();
    assert.strictEqual(s.movieChanges, 1, 'one rating changed');
    assert.strictEqual(scheduled.filter((x) => x.kind === 'movie').length, 1);

    provider = [item('1', 'One'), item('2', 'Two', 9)];
    s = await run();
    assert.strictEqual(s.movieChanges, 1, 'one title dropped by the provider');

    provider = [];
    s = await run();
    assert.strictEqual(s.movieChanges, 0, 'an empty answer (a provider blip) removes nothing');
    const left = (await q('SELECT count(*)::int AS n FROM movie_streams WHERE source_id = $1', [S])).rows[0].n;
    assert.strictEqual(left, 2, 'the titles are kept');

    xtreamVod.getVodStreams = async () => { throw new Error('provider down'); };
    s = await run();
    assert.strictEqual(s.movieChanges, 0, 'a failed download writes nothing');
    assert.deepStrictEqual(scheduled.filter((x) => x.kind === 'movie'), [], 'and rebuilds nothing');
  } finally {
    vodCatalog.scheduleRefresh = realSchedule;
  }
});

// ── The refresh job's decision ────────────────────────────────────────────

test('the refresh job rebuilds only the catalogs that changed, for the accounts that changed', () => {
  const t = changeTracker(false);
  t.add({ movie: 0, series: 0 }, 1);
  t.add(undefined, 2); // an account that failed before its VOD step
  assert.strictEqual(t.skip('movie'), true, 'no changes anywhere: skip');
  assert.strictEqual(t.skip('series'), true);
  t.add({ movie: 5, series: 0 }, 3);
  assert.strictEqual(t.skip('movie'), false);
  assert.strictEqual(t.skip('series'), true);
  assert.deepStrictEqual(t.rebuildOpts('movie'), { sourceIds: [3] });

  const unknown = changeTracker(false);
  unknown.add({ movie: null, series: 0 }, 4);
  assert.strictEqual(unknown.skip('movie'), false, 'unknown changes rebuild');
  assert.deepStrictEqual(unknown.rebuildOpts('movie'), { sourceIds: [4] });

  const resumed = changeTracker(true);
  resumed.add({ movie: 0, series: 0 }, 5);
  assert.strictEqual(resumed.skip('movie'), false, 'a resumed run cannot know its first half');
  assert.deepStrictEqual(resumed.rebuildOpts('movie'), {}, 'so it rebuilds in full');
});

// ── Bundled EPG on account refresh ────────────────────────────────────────

it('an account refresh skips a bundled EPG parsed recently, and parses a stale one', async () => {
  const S = await source('epg');
  await q(`UPDATE iptv_sources SET bundled_epg_url = 'http://test.invalid/xmltv.php', bundled_epg_status = 'ok',
           bundled_epg_last_refreshed = NOW() - interval '1 hour', bundled_epg_channel_count = 10, bundled_epg_program_count = 99 WHERE id = $1`, [S]);
  let parsed = 0;
  const real = epgParser.parseEpgSource;
  epgParser.parseEpgSource = async () => { parsed++; return { success: true, channelCount: 10, programCount: 100 }; };
  try {
    const sixHours = 6 * 3600 * 1000;
    let r = await bundledEpg.ingestBundledEpgForSource(S, { skipIfFreshMs: sixHours });
    assert.strictEqual(r.reason, 'fresh');
    assert.strictEqual(parsed, 0, 'parsed an hour ago: not again');

    r = await bundledEpg.ingestBundledEpgForSource(S, {});
    assert.strictEqual(parsed, 1, 'without skipIfFreshMs (the explicit EPG refresh) it always runs');

    await q(`UPDATE iptv_sources SET bundled_epg_last_refreshed = NOW() - interval '7 hours' WHERE id = $1`, [S]);
    r = await bundledEpg.ingestBundledEpgForSource(S, { skipIfFreshMs: sixHours });
    assert.strictEqual(parsed, 2, 'seven hours old: parsed again');
  } finally {
    epgParser.parseEpgSource = real;
  }
});

// ── What the sidebar shows ────────────────────────────────────────────────

it('the catalog status reports how each rebuild went, and Cancel does nothing when nothing runs', async () => {
  const st = await vodCatalog.getStatus(userId);
  const movie = st.find((x) => x.kind === 'movie');
  assert.ok(movie, 'the movie catalog has a status');
  assert.strictEqual(movie.building, false);
  assert.ok(['full', 'incremental'].includes(movie.last_mode), `last_mode recorded (${movie.last_mode})`);
  assert.ok(movie.last_duration_ms >= 0, 'duration recorded');
  assert.ok(movie.last_full_ms >= 0, 'expected time for the next full rebuild recorded');
  assert.strictEqual(movie.building_mode, null, 'not building any more');
  assert.deepStrictEqual(await vodCatalog.cancelBuild(userId, 'movie'), { cancelled: false });
});

test('the weekly safety-net rebuild keys on the last FULL rebuild, not the last incremental one', async () => {
  const { isStale } = vodCatalog._test;
  const days = (d) => new Date(Date.now() - d * 86400e3).toISOString();
  assert.strictEqual(await isStale(0, 'movie', { status: 'ok', refreshed_at: days(0.1), full_refreshed_at: days(8) }), true,
    'an incremental an hour ago does not hide a full rebuild 8 days ago');
  assert.strictEqual(await isStale(0, 'movie', { status: 'ok', refreshed_at: days(0.1), full_refreshed_at: days(2) }), false,
    'two days is not stale: a daily full rebuild ran for ~8 minutes on the first browse of each day');
  assert.strictEqual(await isStale(0, 'movie', { status: 'ok', refreshed_at: days(8) }), true, 'before this column existed: refreshed_at');
});

it('browsing a stale catalog queues ONE rebuild, which skips itself if the catalog was rebuilt while it waited', async () => {
  const { queued } = vodCatalog._test;
  const stale = new Date(Date.now() - 8 * 86400e3).toISOString();
  await q(`INSERT INTO vod_catalog_meta (user_id, kind, status, refreshed_at, full_refreshed_at)
           VALUES ($1, 'movie', 'ok', $2, $2)
           ON CONFLICT (user_id, kind) DO UPDATE SET status = 'ok', refreshed_at = $2, full_refreshed_at = $2,
             building_mode = NULL, last_attempt_at = NULL`, [userId, stale]);

  // Another heavy job holds the lock, as the first rebuild did on the live laptop.
  let release;
  const holder = pg.withHeavyWork('test holder', () => new Promise((r) => { release = r; }));
  while (!release) await new Promise((r) => setTimeout(r, 20));

  // Three searches while it is stale ("dog stars", "dog star", ...). Count the
  // rebuilds that join the heavy-work queue.
  const realWith = pg.withHeavyWork;
  let waiting = 0;
  pg.withHeavyWork = (label, ...rest) => { if (label === 'catalog movie') waiting++; return realWith(label, ...rest); };
  try {
    for (let i = 0; i < 3; i++) await vodCatalog.ensureFresh(userId, 'movie');
  } finally {
    pg.withHeavyWork = realWith;
  }
  assert.strictEqual(waiting, 1, 'three browses queued one rebuild, not three');

  // Meanwhile the catalog gets rebuilt by someone else.
  const fresh = new Date().toISOString();
  await q(`UPDATE vod_catalog_meta SET refreshed_at = $2, full_refreshed_at = $2 WHERE user_id = $1 AND kind = 'movie'`,
    [userId, fresh]);
  release();
  await holder;
  for (let i = 0; i < 200 && queued.size; i++) await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(queued.size, 0, 'the queued rebuild finished');

  const meta = (await q(`SELECT last_attempt_at, full_refreshed_at FROM vod_catalog_meta WHERE user_id = $1 AND kind = 'movie'`, [userId])).rows[0];
  assert.strictEqual(meta.last_attempt_at, null, 'it did not start a rebuild: the catalog was already fresh');
});
