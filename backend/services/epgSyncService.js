/**
 * The background EPG sync (workers/epgSync.js) as the web app sees it: start a
 * run and report the running one plus recent history from epg_sync_runs.
 *
 * The worker runs as its own process so nodemon restarts never kill it and it
 * never shares the server's event loop. launchd starts it every 30 minutes
 * (scheduled: only sources due a check); startSync() starts a manual run.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const postgresService = require('./postgresService');
const logger = require('../config/logger');

const WORKER = path.join(__dirname, '../workers/epgSync.js');
const LOG = path.join(__dirname, '../logs/epg-sync.log');

/** Start a manual sync, detached. The worker exits at once if one is running. */
function startSync({ force = false, only = null } = {}) {
  const out = fs.openSync(LOG, 'a');
  const child = spawn(process.execPath, [WORKER, ...(force ? ['--force'] : []), ...(only ? [`--only=${only}`] : [])], {
    cwd: path.join(__dirname, '..'), detached: true, stdio: ['ignore', out, out],
    env: { ...process.env, EPG_SYNC_LOWPRI: '' }
  });
  child.unref();
  fs.closeSync(out);
  logger.info(`[epgSync] started manual sync (pid ${child.pid})`);
  return { pid: child.pid };
}

/** The running sync (heartbeat in the last 30s), recent runs, last load. */
async function getStatus() {
  const runs = await postgresService.query(`
    SELECT id, trigger, status, step, progress, started_at, finished_at, summary, sources,
           (status = 'running' AND heartbeat_at > NOW() - interval '30 seconds') AS live
      FROM epg_sync_runs ORDER BY started_at DESC LIMIT 12`);
  const state = await postgresService.query(
    'SELECT MAX(loaded_at) AS loaded_at, MAX(checked_at) AS checked_at FROM epg_source_state');
  const rows = runs.rows;
  return {
    // Quiet for over 30 s: the computer just woke, the database is busy, or the worker died.
    stalled: rows.find(r => r.status === 'running' && !r.live) || null,
    running: rows.find(r => r.live) || null,
    // A 'running' row without a heartbeat is a worker that died; the next run closes it.
    runs: rows.filter(r => r.status !== 'running' || r.live),
    lastLoadedAt: state.rows[0]?.loaded_at || null,
    lastCheckedAt: state.rows[0]?.checked_at || null
  };
}

module.exports = { startSync, getStatus };
