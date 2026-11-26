/**
 * The EPG sync gives way to a user's account save.
 *
 * While the web server saves an account's channels (bulk add, refresh, event
 * listings), it holds a SHARED advisory lock on SAVE_LOCK (postgresService,
 * _raiseSaveFlag). On 2026-11-02 a 27k-channel save that overlapped the sync's
 * guide-links rebuild took 341 s; the next one, after it, 34 s. So before each
 * heavy step, and between batches of a programme load, the sync looks for that
 * lock in pg_locks and waits until it is gone.
 *
 * Looked at, never taken: the sync can't delay a save, and a crashed web server
 * drops the lock with its connection, so the sync can't wait on a dead save.
 *
 * The guide-links rebuild also waits for accounts queued for the channel search
 * (channelGate): their iptv_channels_search rows, which it reads, are written
 * after the save. And it checks between reads, not only before it starts: on
 * 2026-11-03 it started a minute before a bulk add and its one statement ran
 * 7+ minutes alongside it.
 */
const SAVE_LOCK = [7, 4243];   // same as postgresService.SAVE_LOCK

async function savesRunning(db) {
  const { rows } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM pg_locks
                     WHERE locktype = 'advisory' AND classid = $1 AND objid = $2 AND objsubid = 2
                       AND granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())) AS busy`,
    SAVE_LOCK);
  return rows[0].busy;
}

/**
 * Resolve once no save is running. onPause(waitedMs) is called when it starts
 * waiting and on each poll after. Gives up waiting after maxWaitMs (a stuck
 * save should not stop the guide updating for good). Returns ms waited.
 */
async function waitWhileSaving(db, { onPause = () => {}, pollMs = 5000, maxWaitMs = 2 * 3600e3 } = {}) {
  const t0 = Date.now();
  while (await savesRunning(db).catch(() => false)) {
    const waited = Date.now() - t0;
    if (waited > maxWaitMs) break;
    onPause(waited);
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return Date.now() - t0;
}

/**
 * For a long streaming step: returns a function to call between batches that,
 * at most every checkMs, checks for a save and waits it out (returns a promise
 * then, else null so the caller doesn't await on every batch).
 */
function yielder(db, opts = {}, checkMs = 3000) {
  let last = Date.now();
  return () => {
    if (Date.now() - last < checkMs) return null;
    last = Date.now();
    return waitWhileSaving(db, opts).then((ms) => { last = Date.now(); return ms; });
  };
}

/**
 * The user's accounts whose channels are saved but not yet in the channel
 * search: a save queues the account in channel_search_pending (migration 074),
 * and a job in the web server rewrites its iptv_channels_search rows, then
 * deletes the queue row. { count, last } (last = newest queued_at), or null
 * when the table doesn't exist yet.
 */
async function searchQueue(db, userId) {
  const { rows: [t] } = await db.query(`SELECT to_regclass('channel_search_pending') IS NOT NULL AS present`);
  if (!t.present) return null;
  const { rows: [q] } = await db.query(
    `SELECT count(*)::int AS count, max(p.queued_at) AS last
       FROM channel_search_pending p JOIN iptv_sources s ON s.id = p.source_id
      WHERE s.user_id = $1`, [userId]);
  return q;
}

/**
 * For the guide-links rebuild (workers/guideLinks.js), which reads all of a
 * user's feeds from iptv_channels_search: call wait() before reading and
 * between reads. It waits while a save is running, and while any of the user's
 * accounts is queued for the channel search (a rebuild then would miss that
 * account's channels). Each kind of wait is given up after its own total over
 * the whole rebuild (maxSaveWaitMs, maxQueueWaitMs), so a stuck save or queue
 * can't stop the guide updating: the rebuild then reads anyway, and
 * onGiveUp(why, ms) is told. stats: ms paused for each, and how many pauses.
 */
function channelGate(db, userId, {
  pollMs = 5000, maxSaveWaitMs = 2 * 3600e3, maxQueueWaitMs = 30 * 60e3,
  onPause = () => {}, onResume = () => {}, onGiveUp = () => {}
} = {}) {
  const stats = { savesMs: 0, queueMs: 0, pauses: 0, gaveUp: [] };
  const busy = async () => {
    if (!stats.gaveUp.includes('saves') && await savesRunning(db).catch(() => false)) return 'saves';
    if (!stats.gaveUp.includes('queue')) {
      const q = await searchQueue(db, userId).catch(() => null);
      if (q && q.count > 0) return 'queue';
    }
    return null;
  };
  async function wait() {
    let paused = false;
    let ms = 0;
    let mark = Date.now();   // the time from here to the end of each poll (check + sleep) goes to its reason
    for (let why = await busy(); why; why = await busy()) {
      const spent = why === 'saves' ? stats.savesMs : stats.queueMs;
      if (spent >= (why === 'saves' ? maxSaveWaitMs : maxQueueWaitMs)) {
        stats.gaveUp.push(why);
        onGiveUp(why, spent);
        mark = Date.now();
        continue;
      }
      if (!paused) { paused = true; stats.pauses++; }
      onPause(why, spent);
      await new Promise((r) => setTimeout(r, pollMs));
      const dt = Date.now() - mark;
      mark += dt;
      ms += dt;
      if (why === 'saves') stats.savesMs += dt; else stats.queueMs += dt;
    }
    if (paused) onResume(ms);
    return ms;
  }
  return { wait, stats };
}

module.exports = { SAVE_LOCK, savesRunning, waitWhileSaving, yielder, searchQueue, channelGate };
