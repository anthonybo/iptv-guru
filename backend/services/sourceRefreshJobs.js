/**
 * Source refreshes as a server-side job: channels, movies, TV series, or all
 * of them, for every account or a chosen few.
 *
 * This used to be a loop in the My IPTV Sources page that called the server
 * once per account. Leaving the page hid its progress and closing the tab
 * stopped it (a TV Series refresh did 24 of 196 accounts on 2026-10-27, then
 * died with its tab). Now the page only starts a run and watches it; the run
 * lives here, records every account's outcome in source_refresh_runs, and the
 * sidebar shows it from any page.
 *
 * Same rules as the old loop: accounts on one provider host (one MAC for
 * Stalker) run one after another so the provider doesn't rate-limit us, and
 * different hosts run side by side, here at most HOSTS_AT_ONCE so a refresh of
 * 200 accounts doesn't swamp the laptop. Accounts on hosts that no longer
 * resolve are skipped instead of retried. A server restart interrupts a run;
 * on startup the rest of it resumes as a new run.
 */
const logger = require('../config/logger');
const postgresService = require('./postgresService');
const vodCatalog = require('./vodCatalogService');
const { deadHosts } = require('../utils/deadHosts');

const MODES = {
  all: { label: 'Everything', vod: { movies: true, series: true }, channels: true },
  channels: { label: 'Channels', vod: null, channels: true },
  movies: { label: 'Movies', vod: { movies: true, series: false }, channels: false },
  series: { label: 'TV Series', vod: { movies: false, series: true }, channels: false },
};
const HOSTS_AT_ONCE = 4;
const HEARTBEAT_MS = 10e3;
const STALE_MS = 2 * 60e3;         // a running row this quiet belongs to a dead process
const RESUME_DELAY_MS = 30e3;      // after startup, before resuming interrupted runs

/** Runs in this process: id → { cancelled } */
const active = new Map();

const q = (sql, params) => postgresService.query(sql, params);

function hostKey(source) {
  try {
    const url = new URL(source.url);
    const mac = source.mac_address || source.mac;
    return source.type === 'stalker' && mac ? `${url.host}:${mac}` : url.host;
  } catch {
    return String(source.id);
  }
}

function hostname(source) {
  try { return new URL(source.url).hostname; } catch { return null; }
}

async function getRun(id) {
  return (await q('SELECT * FROM source_refresh_runs WHERE id = $1', [id])).rows[0] || null;
}

/** The user's running run (if its heartbeat is fresh) and the last few. */
async function getStatus(userId) {
  const { rows } = await q(
    `SELECT id, mode, scope, status, step, total, done, ok, failed, rate_limited, skipped,
            current, cancel_requested, resumed_from, summary, started_at, heartbeat_at, finished_at,
            step_started_at, timings, NOW() AS server_now,
            (SELECT avg((v->>'ms')::numeric) FROM jsonb_each(results) e(k, v)
              WHERE v->>'status' IN ('ok', 'failed', 'rate_limited')) AS avg_account_ms,
            (status = 'running' AND heartbeat_at > NOW() - make_interval(secs => $2)) AS alive
       FROM source_refresh_runs WHERE user_id = $1 ORDER BY id DESC LIMIT 8`,
    [userId, STALE_MS / 1000]);
  const running = rows.find(r => r.alive) || null;
  if (running) running.eta_seconds = await estimateLeft(userId, running);
  return { running, runs: rows };
}

/**
 * Seconds left, roughly: accounts not done yet at this run's own average per
 * account (HOSTS_AT_ONCE side by side), then each catalog rebuild still to come
 * at its last measured length. null until there is something to go on.
 */
async function estimateLeft(userId, run) {
  const now = new Date(run.server_now).getTime();
  const stepElapsed = run.step_started_at ? (now - new Date(run.step_started_at).getTime()) / 1000 : 0;
  let left = 0;
  let known = true;

  const notDone = run.total - run.done;
  if (notDone > 0) {
    // This run's own average once an account has finished; until then, the
    // average from earlier runs of the same mode.
    let avgMs = run.avg_account_ms;
    if (avgMs == null) {
      avgMs = (await q(
        `SELECT avg((v->>'ms')::numeric) AS ms
           FROM (SELECT results FROM source_refresh_runs WHERE user_id = $1 AND mode = $2 AND id <> $3
                  ORDER BY id DESC LIMIT 20) r, jsonb_each(r.results) e(k, v)
          WHERE v->>'status' = 'ok'`, [userId, run.mode, run.id])).rows[0]?.ms;
    }
    if (avgMs == null) known = false;
    else left += (Number(avgMs) / 1000) * notDone / Math.min(HOSTS_AT_ONCE, notDone);
  }

  const vod = MODES[run.mode].vod;
  if (vod) {
    const kinds = [['series', vod.series, 'TV Series'], ['movie', vod.movies, 'Movies']].filter(k => k[1]);
    const inStep = kinds.findIndex(k => run.step === `Rebuilding the ${k[2]} catalog`);
    for (let i = Math.max(0, inStep); i < kinds.length; i++) {
      const [kind] = kinds[i];
      const last = (await q(
        `SELECT (timings->>$2)::numeric AS ms FROM source_refresh_runs
          WHERE user_id = $1 AND timings ? $2 ORDER BY id DESC LIMIT 1`, [userId, kind])).rows[0];
      if (!last) { known = false; continue; }
      const sec = Number(last.ms) / 1000;
      left += i === inStep ? Math.max(0, sec - stepElapsed) : sec;
    }
  }
  return known ? Math.round(left) : null;
}

/** Per-account outcomes of one run (the page's row badges). */
async function getResults(userId, runId) {
  const { rows } = await q('SELECT results FROM source_refresh_runs WHERE id = $1 AND user_id = $2', [runId, userId]);
  return rows[0]?.results || null;
}

/**
 * Start a run. One at a time per user: asking again while one runs returns it.
 * @returns {{ run: object, alreadyRunning?: boolean }}
 */
async function start(userId, { mode = 'all', sourceIds = null, scope = null, resumedFrom = null } = {}) {
  if (!MODES[mode]) throw new Error(`mode must be one of ${Object.keys(MODES).join(', ')}`);
  const { running } = await getStatus(userId);
  if (running) return { run: running, alreadyRunning: true };

  const ids = Array.isArray(sourceIds) && sourceIds.length ? sourceIds.map(Number).filter(Number.isFinite) : null;
  const { rows: sources } = await q(
    `SELECT id, user_id, name, type, url, username, password, mac_address
       FROM iptv_sources
      WHERE user_id = $1 AND type IN ('xtream', 'stalker') ${ids ? 'AND id = ANY($2::int[])' : ''}
      ORDER BY id`,
    ids ? [userId, ids] : [userId]);
  if (sources.length === 0) throw new Error('No Xtream or Stalker accounts to refresh');

  const label = scope || (ids ? `${sources.length} account${sources.length === 1 ? '' : 's'}` : 'all accounts');
  const { rows: [run] } = await q(
    `INSERT INTO source_refresh_runs (user_id, mode, scope, source_ids, total, step, resumed_from)
     VALUES ($1, $2, $3, $4, $5, 'Starting', $6) RETURNING *`,
    [userId, mode, label, sources.map(s => s.id), sources.length, resumedFrom]);

  const state = { cancelled: false };
  active.set(run.id, state);
  logger.info(`[sourceRefresh] run ${run.id}: ${MODES[mode].label} for ${label} (${sources.length} accounts)`);
  execute(run, sources, state)
    .catch(err => logger.error(`[sourceRefresh] run ${run.id} crashed: ${err.message}`))
    .finally(() => active.delete(run.id));
  return { run };
}

async function cancel(userId, runId) {
  const { rowCount } = await q(
    `UPDATE source_refresh_runs SET cancel_requested = TRUE, step = 'Cancelling'
      WHERE id = $1 AND user_id = $2 AND status = 'running'`, [runId, userId]);
  const state = active.get(Number(runId));
  if (state) state.cancelled = true;
  return rowCount > 0;
}

/** Refresh one account; returns { status: ok|rate_limited|failed|cancelled, error? }. */
async function refreshOne(source, mode, isCancelled) {
  const m = MODES[mode];
  if (m.channels) {
    // Lazy: the route module pulls in half the app.
    const { refreshAccount } = require('../routes/iptvSources');
    const r = await refreshAccount(source.user_id, source.id, { skipVod: true, isCancelled });
    if (r.status === 499) return { status: 'cancelled' };
    if (r.status !== 200 || !r.body?.success) return { status: 'failed', error: r.body?.error || `HTTP ${r.status}` };
    if (r.body.rateLimited) return { status: 'rate_limited', error: r.body.message };
  }
  if (m.vod && !isCancelled()) {
    const vodIngestService = require('./vodIngestService');
    const summary = await vodIngestService.ingestVodForSource(source, m.vod);
    const errors = summary?.errors || [];
    const got = (summary?.movies || 0) + (summary?.series || 0);
    // Rows that changed, for deciding whether the catalogs need rebuilding (null: unknown).
    const changes = { movie: summary?.movieChanges ?? null, series: summary?.seriesChanges ?? null };
    if (errors.length && got === 0) return { status: 'failed', error: errors[0].message, changes };
    if (errors.length) return { status: 'ok', error: `partly: ${errors[0].message}`, changes };
    return { status: 'ok', changes };
  }
  return { status: 'ok' };
}

/**
 * What a run changed, per catalog ('movie' / 'series'), from each account's ingest
 * summary ({ movie, series }: rows inserted/updated/removed, null = unknown).
 *   skip(kind):        nothing changed on any account, the catalog is already right;
 *   rebuildOpts(kind): the accounts to rebuild for (incremental), or {} = in full.
 * A resumed run can't know what its first part changed, so it always rebuilds in full.
 */
function changeTracker(resumed) {
  const total = resumed ? { movie: null, series: null } : { movie: 0, series: 0 };
  const sources = { movie: new Set(), series: new Set() };
  return {
    add(c, sourceId) {
      if (!c) return;
      for (const k of ['movie', 'series']) {
        if (c[k] !== 0) sources[k].add(sourceId);
        if (total[k] === null) continue;
        total[k] = c[k] === null || c[k] === undefined ? null : total[k] + c[k];
      }
    },
    skip: (kind) => total[kind] === 0,
    rebuildOpts: (kind) => (resumed ? {} : { sourceIds: [...sources[kind]] }),
  };
}

async function execute(run, sources, state) {
  const isCancelled = () => state.cancelled;
  const inFlight = new Map();
  const counts = { done: 0, ok: 0, failed: 0, rate_limited: 0, skipped: 0 };
  const changes = changeTracker(Boolean(run.resumed_from));
  let step = 'Checking provider hosts';
  let stepSince = new Date();
  const setStep = (name) => { step = name; stepSince = new Date(); };

  const save = () => q(
    `UPDATE source_refresh_runs
        SET step = $2, done = $3, ok = $4, failed = $5, rate_limited = $6, skipped = $7,
            current = $8, step_started_at = $9, heartbeat_at = NOW()
      WHERE id = $1`,
    [run.id, step, counts.done, counts.ok, counts.failed, counts.rate_limited, counts.skipped,
     JSON.stringify([...inFlight.values()]), stepSince]).catch(() => {});
  const record = (source, outcome) => q(
    `UPDATE source_refresh_runs SET results = results || jsonb_build_object($2::text, $3::jsonb) WHERE id = $1`,
    [run.id, String(source.id), JSON.stringify(outcome)]).catch(() => {});

  // Heartbeat, and a cancel requested from another process or a stale page.
  const beat = setInterval(async () => {
    save();
    try {
      const r = await q('SELECT cancel_requested FROM source_refresh_runs WHERE id = $1', [run.id]);
      if (r.rows[0]?.cancel_requested) state.cancelled = true;
    } catch (_) { /* next beat */ }
  }, HEARTBEAT_MS);

  try {
    await save();
    const dead = await deadHosts([...new Set(sources.map(hostname).filter(Boolean))]);
    const live = [];
    for (const s of sources) {
      if (dead.has(hostname(s))) {
        counts.skipped++; counts.done++;
        await record(s, { status: 'skipped', error: `${hostname(s)} no longer resolves` });
      } else live.push(s);
    }
    if (dead.size) logger.info(`[sourceRefresh] run ${run.id}: skipping accounts on hosts that don't resolve: ${[...dead].join(', ')}`);

    const buckets = new Map();
    for (const s of live) {
      const k = hostKey(s);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(s);
    }
    const queue = [...buckets.values()];
    setStep(`Refreshing ${MODES[run.mode].label}`);
    await save();

    const worker = async () => {
      for (let bucket = queue.shift(); bucket; bucket = queue.shift()) {
        for (const s of bucket) {
          if (isCancelled()) {
            await record(s, { status: 'cancelled' });
            continue;
          }
          const t0 = Date.now();
          inFlight.set(s.id, { id: s.id, name: s.name || hostname(s), host: hostname(s), since: new Date().toISOString() });
          save();
          let outcome;
          try {
            outcome = await refreshOne(s, run.mode, isCancelled);
            changes.add(outcome.changes, s.id);
          } catch (err) {
            outcome = { status: 'failed', error: err.message };
          }
          inFlight.delete(s.id);
          outcome.ms = Date.now() - t0;
          if (outcome.status !== 'cancelled') {
            counts.done++;
            if (counts[outcome.status] !== undefined) counts[outcome.status]++;
          }
          await record(s, outcome);
          await save();
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(HOSTS_AT_ONCE, queue.length) }, worker));

    // The browse catalogs (TV Series / Movies pages) are rebuilt from the raw
    // rows once, now, as a visible step: otherwise a debounced rebuild ran
    // 90 s later with nothing on screen to say so.
    const vod = MODES[run.mode].vod;
    if (vod && !isCancelled() && counts.ok > 0) {
      for (const [kind, want, name] of [['series', vod.series, 'TV Series'], ['movie', vod.movies, 'Movies']]) {
        if (!want) continue;
        // Nothing changed on any account: the catalog is already right. Rebuilding it
        // anyway cost 5-12 minutes of disk churn (2026-10-29: a source with 0 titles).
        if (changes.skip(kind)) {
          vodCatalog.cancelScheduledRefresh(run.user_id, kind);
          logger.info(`[sourceRefresh] run ${run.id}: no ${name} changes — catalog rebuild skipped`);
          continue;
        }
        setStep(`Rebuilding the ${name} catalog`);
        await save();
        vodCatalog.cancelScheduledRefresh(run.user_id, kind);
        try {
          const t0 = Date.now();
          // A resumed run doesn't know what its first part changed: rebuild in full.
          const built = await vodCatalog.refresh(run.user_id, kind, changes.rebuildOpts(kind));
          // Its length is the estimate for the next run's rebuild (null: another
          // rebuild was already running, so this one didn't measure anything).
          if (built !== null) await q(`UPDATE source_refresh_runs SET timings = timings || jsonb_build_object($2::text, $3::int) WHERE id = $1`,
            [run.id, kind, Date.now() - t0]).catch(() => {});
        } catch (err) {
          logger.warn(`[sourceRefresh] run ${run.id}: ${name} catalog rebuild failed: ${err.message}`);
        }
      }
    }
  } catch (err) {
    logger.error(`[sourceRefresh] run ${run.id}: ${err.message}`);
    counts.failed = Math.max(counts.failed, 1);
    setStep(err.message);
  } finally {
    clearInterval(beat);
  }

  const status = isCancelled() ? 'cancelled'
    : counts.failed && !counts.ok ? 'failed'
    : counts.failed ? 'partial' : 'ok';
  const parts = [`${counts.ok} refreshed`];
  if (counts.failed) parts.push(`${counts.failed} failed`);
  if (counts.rate_limited) parts.push(`${counts.rate_limited} rate-limited`);
  if (counts.skipped) parts.push(`${counts.skipped} skipped (host gone)`);
  if (status === 'cancelled') parts.push(`stopped by you after ${counts.done} of ${run.total}`);
  inFlight.clear();
  setStep(null);
  await save();
  await q(
    `UPDATE source_refresh_runs SET status = $2, summary = $3, finished_at = NOW(), current = NULL WHERE id = $1`,
    [run.id, status, parts.join(' · ')]);
  logger.info(`[sourceRefresh] run ${run.id}: ${status} — ${parts.join(', ')}`);
}

/**
 * Runs left "running" by a process that is gone (nodemon restart, crash):
 * mark them interrupted and continue with the accounts they hadn't reached.
 */
async function resumeInterrupted() {
  const { rows } = await q(
    `UPDATE source_refresh_runs
        SET status = 'interrupted', finished_at = NOW(), current = NULL,
            summary = 'Interrupted by a server restart after ' || done || ' of ' || total
      WHERE status = 'running' AND heartbeat_at < NOW() - make_interval(secs => $1)
      RETURNING id, user_id, mode, scope, source_ids, results, cancel_requested`,
    [STALE_MS / 1000]);
  for (const r of rows) {
    if (r.cancel_requested) continue;
    const reached = new Set(Object.keys(r.results || {}).map(Number));
    const rest = r.source_ids.filter(id => !reached.has(id));
    if (rest.length === 0) continue;
    logger.info(`[sourceRefresh] resuming run ${r.id}: ${rest.length} accounts left`);
    await start(r.user_id, { mode: r.mode, sourceIds: rest, scope: r.scope, resumedFrom: r.id })
      .catch(err => logger.warn(`[sourceRefresh] resume of run ${r.id} failed: ${err.message}`));
  }
}

// A restart kills in-process runs; their heartbeat stops. Pick them up once
// the server has settled and the old heartbeat is clearly stale.
setTimeout(() => {
  resumeInterrupted().catch(err => logger.warn(`[sourceRefresh] resume check failed: ${err.message}`));
}, Math.max(RESUME_DELAY_MS, STALE_MS)).unref();

module.exports = { start, cancel, getStatus, getResults, MODES, _test: { changeTracker } };
