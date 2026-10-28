/**
 * epgAiringNowService — keeps epg_airing_now (migration 057), the small copy of
 * epg_programs covering [now, now + 3h], and answers "what is on these
 * channels right now" from it.
 *
 * Why: epg_programs has 207 partitions, and planning a lookup across them
 * measured 30.2s on a fresh pool connection (5.1s for the simpler per-batch
 * form). The data read was a few hundred pages. This table plans in
 * milliseconds and holds ~47k rows.
 *
 * Times: epg_programs stores UTC in `timestamp without time zone` columns and
 * the session runs in America/Phoenix, so every comparison uses NOW() AT TIME
 * ZONE 'UTC'. Plain NOW() put this window 7 hours in the past (fixed
 * 2026-10-27: 34,705 rows counted as on now, 1,370 really were).
 *
 * Correctness: readers still filter on the current time, so a rebuild that runs late can
 * only lose rows, never return a program that is not on. The window is 3h and
 * the rebuild runs every 5 minutes, so a missed run or two loses nothing.
 */
const postgresService = require('./postgresService');
const logger = require('../config/logger');

const WINDOW = '3 hours';
const REFRESH_TIMEOUT_MS = 15 * 60 * 1000;
// Warn when the copy is older than this: past it, programs starting after
// the last rebuild's window are missing.
const STALE_WARN_MS = 30 * 60 * 1000;
// One rebuild at a time across processes (nodemon restarts, scripts).
const LOCK_KEY = 'epg_airing_now_refresh';

let inFlight = null;

/**
 * Rebuild epg_airing_now from epg_programs. Never throws.
 * @returns {Promise<{rows:number, durationMs:number}|null>} null if skipped/failed
 */
function refreshAiringNow() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const started = Date.now();
    let client;
    try {
      client = await postgresService.pool.connect();
      await client.query('BEGIN');
      // SET LOCAL: the connection goes back to the pool afterwards.
      await client.query(`SET LOCAL statement_timeout = ${REFRESH_TIMEOUT_MS}`);
      const lock = await client.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok', [LOCK_KEY]);
      if (!lock.rows[0].ok) {
        await client.query('ROLLBACK');
        logger.info('[airingNow] another rebuild is running — skipped');
        return null;
      }
      // DELETE + INSERT in one transaction: readers keep seeing the previous
      // copy until COMMIT, never an empty table.
      await client.query('DELETE FROM epg_airing_now');
      const ins = await client.query(
        `INSERT INTO epg_airing_now (channel_id, source_id, title, start_time, stop_time)
         SELECT channel_id, source_id, title, start_time, stop_time
           FROM epg_programs
          WHERE stop_time > (NOW() AT TIME ZONE 'UTC')
            AND start_time < (NOW() AT TIME ZONE 'UTC') + interval '${WINDOW}'`
      );
      const durationMs = Date.now() - started;
      await client.query(
        `INSERT INTO epg_airing_now_meta (id, refreshed_at, row_count, duration_ms)
         VALUES (1, NOW(), $1, $2)
         ON CONFLICT (id) DO UPDATE
           SET refreshed_at = EXCLUDED.refreshed_at,
               row_count = EXCLUDED.row_count,
               duration_ms = EXCLUDED.duration_ms`,
        [ins.rowCount, durationMs]
      );
      await client.query('COMMIT');
      logger.info(`[airingNow] rebuilt: ${ins.rowCount} programs in ${durationMs}ms`);
      return { rows: ins.rowCount, durationMs };
    } catch (err) {
      if (client) { try { await client.query('ROLLBACK'); } catch (_) {} }
      logger.warn(`[airingNow] rebuild failed after ${Date.now() - started}ms: ${err.message}`);
      return null;
    } finally {
      if (client) client.release();
    }
  })().finally(() => { inFlight = null; });
  return inFlight;
}

/**
 * Current program title per EPG channel id, for the ids that have one.
 * @param {string[]} tvgIds
 * @returns {Promise<Map<string,string>>}
 */
async function getAiringTitles(tvgIds) {
  const ids = [...new Set((tvgIds || []).filter(Boolean))];
  const out = new Map();
  if (ids.length === 0) return out;
  const { rows } = await postgresService.query(
    `SELECT DISTINCT ON (channel_id) channel_id, title
       FROM epg_airing_now
      WHERE channel_id = ANY($1)
        AND start_time <= (NOW() AT TIME ZONE 'UTC')
        AND stop_time > (NOW() AT TIME ZONE 'UTC')
      ORDER BY channel_id, start_time DESC`,
    [ids]
  );
  for (const r of rows) out.set(r.channel_id, r.title);
  return out;
}

/** Log when the copy has gone stale (the rebuild keeps failing). */
async function warnIfStale() {
  try {
    const { rows } = await postgresService.query(
      'SELECT refreshed_at FROM epg_airing_now_meta WHERE id = 1'
    );
    const at = rows[0] && rows[0].refreshed_at;
    if (!at || Date.now() - new Date(at).getTime() > STALE_WARN_MS) {
      logger.warn(`[airingNow] copy is stale (last rebuilt ${at ? new Date(at).toISOString() : 'never'}) — live EPG lookups will miss programs`);
    }
  } catch (err) {
    logger.warn(`[airingNow] staleness check failed: ${err.message}`);
  }
}

module.exports = {
  refreshAiringNow,
  getAiringTitles,
  warnIfStale,
  WINDOW
};
