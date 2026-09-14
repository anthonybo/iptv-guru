/**
 * vodCatalogService — Plex/Jellyfin-style precomputed browse catalog.
 *
 * Browse/search/genres used to scan + deduplicate the raw 1.8M-row
 * movie_streams table on every page load. This service does that dedup
 * ONCE, in the background (the "library scan"), into the compact
 * vod_catalog_movies / vod_catalog_series tables (one row per unique
 * movie/series a user has). The browse endpoints then read those small,
 * fully-cacheable tables — fast on any hardware, no DB tuning required.
 *
 * The expensive aggregate legitimately exceeds the 30s app-wide
 * statement_timeout, so refreshes run on a dedicated pool client with
 * `SET LOCAL statement_timeout = 0`, exactly like the genres background
 * compute. Browse readers see the previous catalog (MVCC) until the
 * DELETE+INSERT transaction commits — never a half-built catalog.
 */
const postgresService = require('./postgresService');
const logger = require('../config/logger');

// Treat a catalog older than this as stale, so a lazy browse-path check
// rebuilds it to absorb enrichment drift (rows slowly move from 'pn:'
// unenriched to 'm:' canonical groups). A full rebuild is minutes of
// work, so this is a SLOW backstop, not the primary freshness driver —
// that's the explicit refresh fired when a source finishes ingesting
// (vodIngestService), which is the only time the underlying rows change
// in bulk. 6h keeps periodic rebuilds rare while staying current enough.
const STALE_MS = 6 * 60 * 60 * 1000;

// Prevent two concurrent rebuilds of the same (user, kind) — the second
// would just redo the work and fight for the connection. This Set is only
// the cheap in-process half; the authoritative guard is the Postgres
// advisory lock taken in refresh(), which also holds across processes.
const inFlight = new Set();

// Advisory-lock namespace. pg_try_advisory_lock(key1, key2) takes two int4s,
// so the namespace goes in key1 and (userId, kind) is packed into key2.
// Chosen arbitrarily; it only has to not collide with other advisory locks
// in this database.
const ADVISORY_NAMESPACE = 0x564f4443 | 0; // 'VODC'
const KIND_SLOT = { movie: 1, series: 2 };
// Safe while user ids stay under 2^27 — `<<` in JS operates on int32, and the
// key must fit Postgres's int4 anyway. Beyond that two users could collide on
// one lock and serialise each other's rebuilds (correctness is unaffected —
// they would just take turns), so this is a throughput bound, not a hazard.
const advisoryKey = (userId, kind) => (userId << 4) | (KIND_SLOT[kind] || 0);

// This aggregate reads ~1.9GB of movie_streams and legitimately takes minutes.
// How many minutes is dominated by what else is using the disk, not by the
// query: on a quiet machine it completes in 2-4 minutes, but this database
// shares a Postgres instance and a disk with other projects, and under that
// load the same rebuild exceeded 15 minutes and was killed every time.
// Measured during one such period: 4,000-6,800 IOPS and 26-81 MB/s of
// unrelated traffic, with this backend at 0.7% CPU and waiting on
// DataFileRead — starved, not slow.
//
// The timeout is NOT what keeps a long rebuild from hurting anything; the
// advisory lock (one at a time), the heartbeat (abandoned ones get reclaimed)
// and ERROR_BACKOFF_MS (no retry storm) do that. Its only job is to stop a
// genuinely stuck statement running forever, so it can afford to be generous.
// A rebuild that takes 40 minutes on a busy machine and commits is far better
// than one killed at 15 and retried from scratch.
const REFRESH_TIMEOUT_MS =
  parseInt(process.env.VOD_CATALOG_REFRESH_TIMEOUT_MS, 10) || 45 * 60 * 1000;

// How long to wait before retrying after a FAILED rebuild. Without this,
// status = 'error' made isStale() true forever, so every single browse
// request fired another rebuild attempt — each one landing on top of the
// last. That retry storm is what produced the recurring multi-hour
// runaway INSERT, not any one slow query.
const ERROR_BACKOFF_MS = 30 * 60 * 1000;

// How often the rebuilding process proves it is still alive, and how stale
// that proof must get before another process treats the rebuild as abandoned.
// The gap is deliberately wide (10 missed beats): a missed heartbeat only
// means the pool was busy, and killing a live rebuild is far worse than
// waiting a few more minutes to reclaim a dead one.
const HEARTBEAT_INTERVAL_MS = 30 * 1000;
const HEARTBEAT_STALE_MS = 5 * 60 * 1000;

/**
 * Terminate a rebuild left behind by a previous incarnation of this process.
 *
 * This is the piece that actually stops the problem recurring. A rebuild runs
 * for minutes; if the process is killed during it (nodemon restart, deploy,
 * crash), the Postgres backend keeps executing the INSERT against a socket
 * that no longer exists. Neither `statement_timeout` (too coarse to be useful
 * here), `idle_in_transaction_session_timeout` (the transaction never goes
 * idle — it is mid-statement) nor TCP keepalives (they probe idle sockets;
 * a backend busy inside a query never touches the socket to notice) will
 * preempt it. Measured: with the client socket fully gone from the kernel,
 * the backend was still `active` 120s later.
 *
 * So the new process cleans up after the old one. The advisory key is
 * specific to this service's catalog rebuild, and `backend_start` predating
 * this process proves the owner is gone, so this cannot terminate live work.
 *
 * @returns {Promise<number>} how many orphans were terminated
 */
async function reclaimAbandonedRefresh(userId, kind) {
  try {
    // Only proceed when the holder has stopped proving it is alive. The
    // comparison is `NOW() - last_heartbeat` entirely inside Postgres, so it
    // uses ONE clock — mixing the app's clock with the database's is wrong
    // the moment they are on different hosts.
    const stale = await postgresService.query(
      `SELECT last_heartbeat,
              (last_heartbeat IS NULL
               OR last_heartbeat < NOW() - ($3 || ' milliseconds')::interval) AS is_stale
         FROM vod_catalog_meta
        WHERE user_id = $1 AND kind = $2`,
      [userId, kind, String(HEARTBEAT_STALE_MS)]
    );
    const row = stale.rows[0];
    if (!row || !row.is_stale) {
      // Someone is still beating — a live rebuild, possibly in another app
      // instance. Leave it alone.
      return 0;
    }

    const r = await postgresService.query(
      `SELECT pg_terminate_backend(l.pid) AS killed, a.backend_start
         FROM pg_locks l
         JOIN pg_stat_activity a ON a.pid = l.pid
        WHERE l.locktype = 'advisory'
          AND l.classid  = $1
          AND l.objid    = $2
          AND l.pid <> pg_backend_pid()`,
      [ADVISORY_NAMESPACE, advisoryKey(userId, kind)]
    );
    if (r.rows.length) {
      logger.warn(
        `[vodCatalog] reclaimed ${r.rows.length} abandoned ${userId}:${kind} rebuild(s) — ` +
        `last heartbeat ${row.last_heartbeat || 'never'}`
      );
    }
    return r.rows.length;
  } catch (e) {
    logger.warn(`[vodCatalog] reclaim ${userId}:${kind} failed: ${e.message}`);
    return 0;
  }
}

/**
 * Starts the liveness timer for a rebuild. It writes on a POOL connection,
 * not the rebuild's own — that one is blocked inside the long INSERT and
 * could not write even if we asked it to. `unref()` so a pending beat never
 * holds the process open.
 */
function startHeartbeat(userId, kind) {
  const beat = () => {
    postgresService.query(
      `UPDATE vod_catalog_meta SET last_heartbeat = NOW() WHERE user_id = $1 AND kind = $2`,
      [userId, kind]
    ).catch((e) => logger.warn(`[vodCatalog] heartbeat ${userId}:${kind} failed: ${e.message}`));
  };
  const timer = setInterval(beat, HEARTBEAT_INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();
  return timer;
}

const KINDS = {
  movie: {
    catalog: 'vod_catalog_movies',
    idCol: 'movie_id',
    rawTable: 'movie_streams',
    canonTable: 'movies',
    canonId: 'movie_id',
    // movie_streams carries provider rating + an added_at timestamp.
    ratingExpr: 'COALESCE(c.rating_tmdb, ms.rating, ms.rating_fallback)',
    addedAtCol: 'ms.added_at',
  },
  series: {
    catalog: 'vod_catalog_series',
    idCol: 'series_id',
    rawTable: 'series_sources',
    canonTable: 'series',
    canonId: 'series_id',
    // series_sources has NO rating / rating_fallback / added_at columns —
    // only the canonical series rating, and created_at as the recency proxy.
    ratingExpr: 'c.rating_tmdb',
    addedAtCol: 'ms.created_at',
  },
};

// Only sources that can actually serve a stream belong in a catalogue.
//
// Without this the grid listed every title the account had ever seen: 1.35M of
// this user's 1.9M movies sat on expired, failing or throttled accounts, so
// roughly seven clicks in ten ended in an upstream 404/406/401. A smaller
// catalogue that plays beats a huge one that mostly doesn't.
//
//   expired      — subscription ended. Not coming back on its own.
//   rate_limited — provider is refusing us right now.
//   failure_count >= 3 — the same threshold getAccountHealth uses for a red
//                  dot; a source that has failed three refreshes running is
//                  not serving anything.
//
// Sources with no expiry date (Stalker/M3U) are kept — they never expire.
// Nothing is deleted here; a source that recovers reappears on the next
// rebuild because the underlying movie_streams/series_sources rows are intact.
const PLAYABLE_SOURCE_SQL = `(
       s.exp_date IS NULL
    OR s.exp_date !~ '^[0-9]{1,12}$'
    OR (s.exp_date::bigint * 1000) > (EXTRACT(EPOCH FROM NOW()) * 1000)
  )
  AND COALESCE(s.last_refresh_status, '') <> 'rate_limited'
  AND COALESCE(s.failure_count, 0) < 3`;

function buildRefreshSql(kind) {
  const k = KINDS[kind];
  // dedup_key collapses provider-copies of the same title: enriched rows
  // group by canonical id, unenriched by normalized provider name.
  const dedupKey = `COALESCE('m:' || c.id::text, 'pn:' || md5(lower(trim(ms.provider_name))))`;
  return `
    INSERT INTO ${k.catalog}
      (user_id, dedup_key, ${k.idCol}, rep_stream_id,
       title, year, poster_url, rating, enriched, genres, source_count, max_added_at)
    SELECT
      $1 AS user_id,
      ${dedupKey} AS dedup_key,
      MAX(c.id) AS canon_id,
      MIN(ms.id) AS rep_stream_id,
      COALESCE(MIN(c.title), MIN(ms.provider_name)) AS title,
      MAX(c.year) AS year,
      COALESCE(MAX(c.poster_url), MIN(ms.poster_fallback)) AS poster_url,
      MAX(${k.ratingExpr}) AS rating,
      bool_or(c.id IS NOT NULL) AS enriched,
      normalize_genres(COALESCE(MAX(c.genres), '{}'::text[])) AS genres,
      COUNT(*)::int AS source_count,
      MAX(${k.addedAtCol}) AS max_added_at
    FROM ${k.rawTable} ms
    JOIN iptv_sources s ON s.id = ms.source_id AND s.user_id = $1
      AND ${PLAYABLE_SOURCE_SQL}
    LEFT JOIN ${k.canonTable} c ON c.id = ms.${k.canonId}
    GROUP BY ${dedupKey}
  `;
}

/**
 * Rebuild one user's catalog for `kind` ('movie'|'series') transactionally.
 * Resolves to the row count written. Concurrent calls for the same
 * (user, kind) are coalesced (the later call returns null).
 */
async function refresh(userId, kind) {
  if (!KINDS[kind]) throw new Error(`Unknown catalog kind: ${kind}`);
  const lock = `${userId}:${kind}`;
  if (inFlight.has(lock)) {
    logger.info(`[vodCatalog] refresh ${lock} already in flight — skipping`);
    return null;
  }
  inFlight.add(lock);

  const k = KINDS[kind];
  let client;
  let holdsAdvisoryLock = false;
  let heartbeat = null;
  const t0 = Date.now();
  try {
    client = await postgresService.pool.connect();

    // ── TCP keepalives on this long-lived connection ──────────────────
    // The rebuild holds one connection for minutes, so give it keepalives to
    // survive NAT/firewall idle timeouts rather than inherit the OS default
    // (`tcp_keepalives_idle = 0` means 2 hours on macOS). These are
    // `context: user`, so the change is scoped to this connection instead of
    // being applied server-wide, and they are no-ops over a Unix socket.
    //
    // They do NOT solve the orphaned-backend problem, despite looking like
    // they should: keepalives probe *idle* sockets, and a backend busy inside
    // a query never touches the socket to observe the error. Measured — with
    // the client socket gone from the kernel entirely, the backend was still
    // `state = active` 120s later. reclaimAbandonedRefresh() is what handles
    // that case.
    try {
      await client.query('SET tcp_keepalives_idle = 30');
      await client.query('SET tcp_keepalives_interval = 10');
      await client.query('SET tcp_keepalives_count = 3');
    } catch (e) {
      logger.warn(`[vodCatalog] could not set TCP keepalives: ${e.message}`);
    }

    // ── Cross-process mutual exclusion ────────────────────────────────
    // The `inFlight` Set above only covers THIS Node process. A nodemon
    // restart, a second worker, or a crash leaves the previous rebuild's
    // Postgres backend still running its INSERT while the new process
    // starts another one — which then blocks on the meta row lock, and
    // the pile-up starves every other VOD query. A session-level advisory
    // lock is the right primitive because it is visible to every connection,
    // not just this process.
    //
    // Release-on-disconnect is NOT enough on its own: an orphaned backend
    // mid-statement keeps its connection (and this lock) until the statement
    // finishes, which is why the branch below reclaims it explicitly rather
    // than waiting.
    const lockRes = await client.query(
      'SELECT pg_try_advisory_lock($1, $2) AS got',
      [ADVISORY_NAMESPACE, advisoryKey(userId, kind)]
    );
    if (!lockRes.rows[0]?.got) {
      // Someone holds the lock. Either a live rebuild (fine, skip) or a
      // backend orphaned by a previous incarnation of this process, which
      // would otherwise hold it until its statement_timeout expires.
      const reclaimed = await reclaimAbandonedRefresh(userId, kind);
      if (!reclaimed) {
        logger.info(`[vodCatalog] refresh ${lock} already running in another process — skipping`);
        return null;
      }
      // pg_terminate_backend only *signals*; the backend releases its locks
      // when it actually exits, a moment later. A single immediate retry
      // loses that race, so poll briefly.
      let reacquired = false;
      for (let attempt = 0; attempt < 10 && !reacquired; attempt++) {
        await new Promise((r) => setTimeout(r, 200));
        const retry = await client.query(
          'SELECT pg_try_advisory_lock($1, $2) AS got',
          [ADVISORY_NAMESPACE, advisoryKey(userId, kind)]
        );
        reacquired = Boolean(retry.rows[0]?.got);
      }
      if (!reacquired) {
        logger.info(`[vodCatalog] refresh ${lock} still locked after reclaim — skipping`);
        return null;
      }
    }
    holdsAdvisoryLock = true;

    // Publish "building" in its OWN committed transaction, BEFORE the long
    // work starts. Writing it inside the rebuild transaction (as this used
    // to) meant MVCC hid it from every other connection until COMMIT —
    // i.e. nobody could see a rebuild was in progress for the entire time
    // it mattered, so ensureFresh kept firing more of them.
    await client.query(
      `INSERT INTO vod_catalog_meta (user_id, kind, status, last_attempt_at, last_heartbeat)
            VALUES ($1, $2, 'building', NOW(), NOW())
       ON CONFLICT (user_id, kind)
       DO UPDATE SET status = 'building', last_attempt_at = NOW(), last_heartbeat = NOW()`,
      [userId, kind]
    );
    // Seeded above, then refreshed on a timer for as long as this process
    // lives. reclaimAbandonedRefresh() reads it to tell a dead holder from a
    // slow one.
    heartbeat = startHeartbeat(userId, kind);

    await client.query('BEGIN');
    // This aggregate over the raw table legitimately takes minutes, so the
    // dedicated client opts out of the app-wide 30s cap — but NOT into an
    // unbounded one. See REFRESH_TIMEOUT_MS.
    await client.query(`SET LOCAL statement_timeout = ${REFRESH_TIMEOUT_MS}`);
    // If this process dies mid-rebuild (nodemon restart, crash, deploy), the
    // Postgres backend keeps running the INSERT against a socket nobody will
    // ever send COMMIT on — the work completes, is rolled back, and the whole
    // expensive rebuild is wasted while its locks block everything else.
    // This makes Postgres reap that abandoned transaction itself.
    await client.query('SET LOCAL idle_in_transaction_session_timeout = 60000');
    await client.query(`DELETE FROM ${k.catalog} WHERE user_id = $1`, [userId]);
    const res = await client.query(buildRefreshSql(kind), [userId]);
    // Precompute the genre-count list now (catalog rows are hot in this
    // txn) so /genres is a trivial meta read rather than a cold full
    // unnest+GROUP BY on the browse path.
    const g = await client.query(
      `SELECT g.genre, COUNT(*)::int AS count
         FROM ${k.catalog}, unnest(genres) AS g(genre)
        WHERE user_id = $1
        GROUP BY g.genre
        ORDER BY count DESC, g.genre ASC`,
      [userId]
    );
    await client.query(
      `UPDATE vod_catalog_meta
          SET refreshed_at = NOW(), row_count = $3, status = 'ok', genres_json = $4,
              last_attempt_at = NOW(), last_error = NULL
        WHERE user_id = $1 AND kind = $2`,
      [userId, kind, res.rowCount, JSON.stringify(g.rows)]
    );
    await client.query('COMMIT');
    logger.info(`[vodCatalog] rebuilt ${kind} catalog for user ${userId}: ${res.rowCount} rows in ${Date.now() - t0}ms`);

    // Every rebuild replaces the whole table, so the planner statistics are
    // stale the moment it commits. Waiting for autovacuum is not good enough:
    // this table reached 353k rows having never been analyzed at all
    // (`last_analyze` NULL, `n_live_tup` 0), and search plans chosen from
    // default estimates were part of why it timed out. ANALYZE here costs
    // ~20s at the end of a multi-minute job. Outside the transaction so it
    // does not extend the write locks; failure is not fatal.
    try {
      await client.query(`ANALYZE ${k.catalog}`);
    } catch (e) {
      logger.warn(`[vodCatalog] ANALYZE ${k.catalog} failed: ${e.message}`);
    }
    return res.rowCount;
  } catch (err) {
    if (client) { try { await client.query('ROLLBACK'); } catch (_) {} }
    try {
      // last_attempt_at is what gives the failure a cooldown — without it
      // status = 'error' made isStale() true on every subsequent request.
      await postgresService.query(
        `UPDATE vod_catalog_meta
            SET status = 'error', last_attempt_at = NOW(), last_error = $3
          WHERE user_id = $1 AND kind = $2`,
        [userId, kind, String(err.message || '').slice(0, 500)]
      );
    } catch (_) {}
    logger.error(`[vodCatalog] refresh ${lock} failed after ${Date.now() - t0}ms: ${err.message}`);
    throw err;
  } finally {
    if (heartbeat) clearInterval(heartbeat);

    // Undo the session-level keepalive SETs. `pg` does not reset session
    // state on release(), so without this the connection rejoins the pool
    // carrying them. Harmless in itself (keepalives on a pooled socket are
    // fine), but leaving per-connection settings scattered across the pool
    // makes behaviour depend on which connection a query happens to get.
    if (client) {
      try {
        await client.query('RESET tcp_keepalives_idle');
        await client.query('RESET tcp_keepalives_interval');
        await client.query('RESET tcp_keepalives_count');
      } catch (e) {
        logger.warn(`[vodCatalog] could not reset TCP keepalives: ${e.message}`);
      }
    }

    // Release the advisory lock explicitly. It would also drop when the
    // connection closes, but pool clients are reused, so an unreleased lock
    // would travel with the connection and block every later rebuild.
    if (client && holdsAdvisoryLock) {
      try {
        await client.query(
          'SELECT pg_advisory_unlock($1, $2)',
          [ADVISORY_NAMESPACE, advisoryKey(userId, kind)]
        );
      } catch (e) {
        // If we can't unlock, the connection is in a bad state — destroy it
        // rather than return a lock-holding client to the pool.
        logger.warn(`[vodCatalog] advisory unlock ${lock} failed: ${e.message}`);
        try { client.release(true); } catch (_) {}
        client = null;
      }
    }
    if (client) client.release();
    inFlight.delete(lock);
  }
}

const refreshMovies = (userId) => refresh(userId, 'movie');
const refreshSeries = (userId) => refresh(userId, 'series');

/** Fire-and-forget rebuild (used post-ingest); errors are logged, not thrown. */
function refreshInBackground(userId, kind) {
  refresh(userId, kind).catch((e) =>
    logger.error(`[vodCatalog] background refresh ${userId}:${kind} failed: ${e.message}`)
  );
}

// Debounce post-ingest rebuilds: a bulk refresh fires ingestVodForSource
// once PER source, but the catalog only needs ONE rebuild after the batch
// settles. Each schedule call resets the timer, so the rebuild runs once,
// ~DEBOUNCE_MS after the last source finishes.
const REFRESH_DEBOUNCE_MS = 90 * 1000;
const refreshTimers = new Map();

function scheduleRefresh(userId, kind, delayMs = REFRESH_DEBOUNCE_MS) {
  if (!KINDS[kind] || !userId) return;
  const key = `${userId}:${kind}`;
  const existing = refreshTimers.get(key);
  if (existing) clearTimeout(existing);
  const t = setTimeout(() => {
    refreshTimers.delete(key);
    refreshInBackground(userId, kind);
  }, delayMs);
  if (typeof t.unref === 'function') t.unref(); // never keep the process alive
  refreshTimers.set(key, t);
  logger.info(`[vodCatalog] scheduled ${kind} catalog rebuild for user ${userId} in ${Math.round(delayMs / 1000)}s`);
}

async function getMeta(userId, kind) {
  const r = await postgresService.query(
    `SELECT refreshed_at, row_count, status, genres_json, last_attempt_at, last_error,
            last_heartbeat,
            (last_heartbeat IS NOT NULL
             AND last_heartbeat > NOW() - INTERVAL '5 minutes') AS builder_alive
       FROM vod_catalog_meta WHERE user_id = $1 AND kind = $2`,
    [userId, kind]
  );
  return r.rows[0] || null;
}

/**
 * Genre-count list for the filter. Served from the precomputed
 * genres_json on the meta row (built at refresh time). If it's missing
 * (catalog built before this existed), compute once, store, and return —
 * self-healing without waiting for the next full refresh.
 */
async function getGenres(userId, kind) {
  if (!KINDS[kind]) throw new Error(`Unknown catalog kind: ${kind}`);
  const meta = await getMeta(userId, kind);
  if (meta && Array.isArray(meta.genres_json)) return meta.genres_json;
  const k = KINDS[kind];
  const r = await postgresService.query(
    `SELECT g.genre, COUNT(*)::int AS count
       FROM ${k.catalog}, unnest(genres) AS g(genre)
      WHERE user_id = $1
      GROUP BY g.genre
      ORDER BY count DESC, g.genre ASC`,
    [userId]
  );
  try {
    await postgresService.query(
      `UPDATE vod_catalog_meta SET genres_json = $3 WHERE user_id = $1 AND kind = $2`,
      [userId, kind, JSON.stringify(r.rows)]
    );
  } catch (_) { /* best-effort cache; not fatal */ }
  return r.rows;
}

/**
 * True if the catalog should be rebuilt: missing, errored, or older than
 * STALE_MS — but never more often than ERROR_BACKOFF_MS after a failure.
 *
 * That backoff is the important half. `status === 'error'` on its own used to
 * mean "stale", so a catalog that failed to build was retried by EVERY browse
 * request. Each retry is a multi-minute DELETE+INSERT over ~2M rows, so they
 * stacked until the database was doing nothing else. The catalog being stale
 * is a mild problem; rebuilding it in a loop is a severe one.
 */
async function isStale(userId, kind, meta) {
  const m = meta === undefined ? await getMeta(userId, kind) : meta;
  if (!m) return true;

  if (m.status === 'error') {
    const last = m.last_attempt_at ? new Date(m.last_attempt_at).getTime() : 0;
    return Date.now() - last > ERROR_BACKOFF_MS;
  }

  if (!m.refreshed_at) return true;
  return Date.now() - new Date(m.refreshed_at).getTime() > STALE_MS;
}

// Fallback for a 'building' row written before heartbeats existed (or if the
// heartbeat column is somehow null): treat the marker as abandoned once it is
// older than a rebuild could possibly be. `builder_alive` is the primary,
// much faster signal — this only catches rows it cannot speak for.
const BUILDING_STALE_MS = REFRESH_TIMEOUT_MS + 5 * 60 * 1000;

/**
 * Lazily kick a background rebuild if the catalog is stale and not already
 * building. Cheap to call on the browse path — it never blocks the request.
 */
async function ensureFresh(userId, kind) {
  try {
    const meta = await getMeta(userId, kind);

    if (meta && meta.status === 'building') {
      // A live heartbeat is proof the builder still exists, whichever process
      // or host it is on. Trust it over any wall-clock guess.
      if (meta.builder_alive) return;
      const started = meta.last_attempt_at ? new Date(meta.last_attempt_at).getTime() : 0;
      // No heartbeat to go on (pre-heartbeat row): fall back to age.
      if (meta.last_heartbeat == null && Date.now() - started < BUILDING_STALE_MS) return;
      // Abandoned marker: the owner died without writing 'ok' or 'error'.
      // Force the rebuild rather than falling through to isStale(), which
      // reads `refreshed_at` — the last SUCCESSFUL build. That is usually
      // recent, so isStale() says "fresh" and the retry never happens; the
      // catalog then sits in 'building' forever while the log claims it is
      // retrying.
      logger.warn(
        `[vodCatalog] ${userId}:${kind} stuck in 'building' since ${meta.last_attempt_at} ` +
        `(last heartbeat ${meta.last_heartbeat || 'never'}) — retrying`
      );
      refreshInBackground(userId, kind);
      return;
    }

    // Pass the meta we already read; isStale would otherwise re-query it on
    // every browse request just to answer the same question.
    if (await isStale(userId, kind, meta)) refreshInBackground(userId, kind);
  } catch (e) {
    logger.warn(`[vodCatalog] ensureFresh ${userId}:${kind} check failed: ${e.message}`);
  }
}

module.exports = {
  refresh,
  refreshMovies,
  refreshSeries,
  refreshInBackground,
  scheduleRefresh,
  getMeta,
  getGenres,
  isStale,
  ensureFresh,
  reclaimAbandonedRefresh,
  STALE_MS,
};
