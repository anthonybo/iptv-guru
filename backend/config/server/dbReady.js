// The shared "Postgres is ready" promise, plus the bundled-EPG 'pending'
// reconcile that waits on it. Runs once, on first require (from server.js).
const logger = require('../logger');

// Single shared "Postgres is ready" gate. On a cold boot the DB process and
// this server start together; without this, DB-dependent startup tasks fire
// while Postgres is still "starting up" and fail (leaving inits half-done and
// flooding the log). Each DB-gated task below awaits this one memoized probe.
// app.listen stays UNGATED so /api/health serves during recovery. Resolves
// even on timeout (via .catch) so a never-up DB degrades rather than hangs.
const postgresService = require('../../services/postgresService');
const dbReady = postgresService.waitForReady()
  .then(() => logger.info('[startup] DB ready — releasing DB-gated startup tasks'))
  .catch((e) => logger.error(`[startup] DB readiness wait failed: ${e.message}`));

// Reconcile bundled-EPG ingest state that a previous crash may have
// left dangling. The ingest pipeline writes status='pending' at the
// start and 'ok'/'failed' at the end; if the process died between
// those two writes (e.g. the SAX parser.resume crash we fixed), the
// row sits in 'pending' forever and the UI shows a permanently
// pulsing cyan dot. We never have an in-process ingest at boot, so
// any 'pending' row found here is by definition orphaned.
(async () => {
  try {
    await dbReady;
    const { pool } = require('../../services/postgresService');
    const { rowCount } = await pool.query(`
      UPDATE iptv_sources
         SET bundled_epg_status = 'failed',
             bundled_epg_error  = 'interrupted: backend restarted mid-refresh'
       WHERE bundled_epg_status = 'pending'
    `);
    if (rowCount > 0) {
      logger.warn(`[startup] reconciled ${rowCount} bundled-EPG rows stuck in 'pending' from a prior crash`);
    }
  } catch (e) {
    logger.warn(`[startup] bundled-EPG pending reconcile skipped: ${e.message}`);
  }
})();

module.exports = { dbReady };
