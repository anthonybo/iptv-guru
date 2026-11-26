/**
 * Rebuilds iptv_channels_search (the cross-account search copy, migration 033)
 * and iptv_channel_names for accounts whose channels were just saved, in
 * batches, after the saves.
 *
 * saveChannels used to rebuild an account's search rows inside its own
 * transaction. That was ~75% of a save: 16 s of 21 s for 32k channels on a
 * quiet machine and 140 s on a busy one (2026-11-02). A bulk add of one panel
 * then rebuilt the same channel names once per account. Now a save only queues
 * the account (channel_search_pending, migration 074, in the save's own
 * transaction, so a restart loses nothing) and this rebuilds the queue:
 *  - once no save has run for QUIET_MS, or at least every MAX_LAG_MS while a
 *    bulk add keeps saving;
 *  - many accounts per transaction, inserted in name order, so the search
 *    indexes are walked once per batch rather than once per account;
 *  - then the search GIN indexes' pending lists are merged once, while saves
 *    are quiet. Only autovacuum used to merge them, at random times, and every
 *    search scans the whole unmerged list (40 MB, 85k rows on 2026-11-02).
 *
 * The cost: an added account's channels reach channel search a few seconds
 * after the account shows Done (QUIET_MS after the last save, at most
 * MAX_LAG_MS). Stream tests, the channels page and playback read the account's
 * own partition and are not affected.
 */
const pg = require('./postgresService');
const logger = require('../config/logger');

const QUIET_MS = parseInt(process.env.SEARCH_SYNC_QUIET_MS, 10) || 8000;
const MAX_LAG_MS = parseInt(process.env.SEARCH_SYNC_MAX_LAG_MS, 10) || 120000;
const BATCH_SOURCES = 25;
const BATCH_CHANNELS = 300000;
const SEARCH_GIN_INDEXES = ['idx_iptv_channels_search_name_trgm', 'iptv_channels_search_name_tsv_idx'];
// The first merge after a long gap is big (the pool's 30 s statement timeout
// cancelled it on 2026-11-03). It runs while saves are quiet, so let it finish.
const MERGE_TIMEOUT_MS = parseInt(process.env.SEARCH_SYNC_MERGE_TIMEOUT_MS, 10) || 10 * 60 * 1000;

let timer = null;
let lastNotifyAt = 0;
let firstNotifyAt = null;
let running = null;
let again = false;
const stats = { runs: 0, batches: [] };

/** A save just queued an account: rebuild soon, once saves go quiet. */
function notify() {
    const now = Date.now();
    lastNotifyAt = now;
    if (firstNotifyAt === null) firstNotifyAt = now;
    if (running) { again = true; return; }
    schedule(QUIET_MS);
}

function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(tick, ms);
    if (timer.unref) timer.unref();
}

function tick() {
    timer = null;
    const now = Date.now();
    const overdue = firstNotifyAt !== null && now - firstNotifyAt >= MAX_LAG_MS;
    const quiet = now - lastNotifyAt >= QUIET_MS && pg.savesInFlight() === 0;
    if (!quiet && !overdue) {
        schedule(Math.min(1000, QUIET_MS));
        return;
    }
    runNow().catch(() => {});
}

/** Rebuild everything queued now (startup, tests). Resolves when done. */
function runNow() {
    if (running) { again = true; return running; }
    clearTimeout(timer);
    timer = null;
    firstNotifyAt = null;
    running = syncPending()
        .catch((e) => { logger.error(`[searchSync] failed: ${e.message}`); })
        .finally(() => {
            running = null;
            if (again) { again = false; notify(); }
        });
    return running;
}

async function nextBatch() {
    const r = await pg.query(
        `SELECT p.source_id, p.queued_at::text AS queued_at, COALESCE(s.channel_count, 0) AS channels
           FROM channel_search_pending p
           JOIN iptv_sources s ON s.id = p.source_id
          ORDER BY p.queued_at
          LIMIT $1`,
        [BATCH_SOURCES]
    );
    const batch = [];
    let channels = 0;
    for (const row of r.rows) {
        if (batch.length && channels + row.channels > BATCH_CHANNELS) break;
        batch.push(row);
        channels += row.channels;
    }
    return batch;
}

/** Fold the search GIN indexes' pending lists into the indexes (in the caller's transaction). */
async function mergeSearchIndexes(client) {
    await client.query(`SET LOCAL statement_timeout = ${MERGE_TIMEOUT_MS}`);
    await client.query(
        `SELECT gin_clean_pending_list(c.oid) FROM pg_class c WHERE c.relkind = 'i' AND c.relname = ANY($1)`,
        [SEARCH_GIN_INDEXES]
    );
}

async function syncPending() {
    stats.runs += 1;
    const t0 = Date.now();
    let accounts = 0;
    let rows = 0;
    for (;;) {
        const batch = await nextBatch();
        if (!batch.length) break;
        const ids = batch.map((b) => b.source_id).sort((a, b) => a - b);
        const tb = Date.now();
        const inserted = await pg.transaction(async (client) => {
            await client.query(`SET LOCAL statement_timeout = ${parseInt(process.env.SEARCH_SYNC_TIMEOUT_MS, 10) || 20 * 60 * 1000}`);
            await client.query(`SET LOCAL maintenance_work_mem = '512MB'`);
            // Let this batch's GIN entries pile up in the pending list; they are merged once below.
            await client.query(`SET LOCAL gin_pending_list_limit = '256MB'`);
            await client.query(
                'SELECT pg_advisory_xact_lock($1, id) FROM unnest($2::int[]) AS id ORDER BY id',
                [pg.SEARCH_ROWS_LOCK, ids]
            );
            await client.query('DELETE FROM iptv_channels_search WHERE source_id = ANY($1::int[])', [ids]);
            const ins = await client.query(
                `INSERT INTO iptv_channels_search
                     (source_id, channel_id, user_id, name, logo_url, stream_url, tvg_id, group_title)
                 SELECT c.source_id, c.channel_id, s.user_id, c.name, c.logo_url, c.stream_url, c.tvg_id, c.group_title
                   FROM iptv_channels c
                   JOIN iptv_sources s ON s.id = c.source_id
                  WHERE c.source_id = ANY($1::int[])
                  ORDER BY s.user_id, c.name`,
                [ids]
            );
            await pg.recountSourceCategories(client, ids);
            // An account saved again while this ran keeps its (newer) queue row
            // and is rebuilt on the next pass.
            await client.query(
                `DELETE FROM channel_search_pending p
                  USING unnest($1::int[], $2::timestamptz[]) AS b(id, at)
                  WHERE p.source_id = b.id AND p.queued_at = b.at`,
                [batch.map((b) => b.source_id), batch.map((b) => b.queued_at)]
            );
            return ins.rowCount;
        });
        for (const id of ids) await pg.addChannelNames(id);
        stats.batches.push(ids.length);
        accounts += ids.length;
        rows += inserted;
        logger.info(`[searchSync] ${ids.length} account(s), ${inserted} search rows in ${Date.now() - tb}ms`);
    }
    if (!accounts) return { accounts, rows };
    if (pg.savesInFlight() === 0) {
        const tf = Date.now();
        try {
            await pg.transaction((client) => mergeSearchIndexes(client));
            logger.info(`[searchSync] merged the search indexes' pending entries in ${Date.now() - tf}ms`);
        } catch (e) {
            // The rows are rebuilt; only the merge is left, for the next pass or autovacuum.
            logger.warn(`[searchSync] merge of the search indexes' pending entries stopped after ${Date.now() - tf}ms: ${e.message}`);
        }
    }
    logger.info(`[searchSync] done: ${accounts} account(s), ${rows} rows in ${Date.now() - t0}ms`);
    return { accounts, rows };
}

module.exports = {
    notify,
    runNow,
    _test: { stats, syncPending, mergeSearchIndexes },
};
