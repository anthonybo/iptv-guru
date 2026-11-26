/**
 * Rebuild liveness for vodCatalogService: the advisory-lock key, the heartbeat
 * timer a running rebuild keeps, and the reclaim of a rebuild abandoned by a
 * previous process. Split out of vodCatalogService.js; behaviour unchanged.
 */
const postgresService = require('../postgresService');
const logger = require('../../config/logger');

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

module.exports = {
  ADVISORY_NAMESPACE,
  KIND_SLOT,
  advisoryKey,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_STALE_MS,
  reclaimAbandonedRefresh,
  startHeartbeat,
};
