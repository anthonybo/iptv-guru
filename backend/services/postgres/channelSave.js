// saveChannels: the global save slot, the cross-process "save running" flag,
// and the TRUNCATE+COPY of one source's channel list into its partition.
// The slot and flag counters live only here (single instance per process).
// pg-copy-streams is maintained by the node-postgres author; provides
// the COPY FROM / TO streaming interface that node-pg itself doesn't
// expose. Used by saveChannels for bulk-loading channel rows into a
// source's partition — the fastest Postgres ingest path.
const { from: copyFrom } = require('pg-copy-streams');
const { tabEscape, streamRowsToCopy } = require('../../utils/pgCopyHelpers');
const logger = require('../../utils/logger');
const { pool } = require('./core');
const { ensureChannelsPartition } = require('./sources');

// ============================================================================
// Channel Operations
// ============================================================================

// Global saveChannels semaphore. Each refresh borrows a client and
// holds it for tens of seconds during the COPY + index build. Without
// a cap, a bulk-refresh of 75 sources across many hosts saturates the
// pool — user-facing queries time out with "timeout exceeded when
// trying to connect" because the pool can't hand out a free client.
//
// MAX_CONCURRENT_SAVES=1 — fully serialised. Empirically, two
// concurrent saves (each TRUNCATE-then-COPY into a per-source
// partition) didn't conflict on locks directly but DID saturate
// Postgres' WAL fsync queue. A clean save is ~3-5 s; with two
// running plus VOD UPSERTs in the background, saves stretched to
// 50-135 s. Going sequential keeps each save snappy and the UI
// reads (series listings, source health) responsive. Total bulk
// time is barely worse — 75 sources × 5 s ≈ 6 min instead of 4 min
// at parallel-2, and the user perceives each completion instantly
// instead of waiting two-at-a-time.
const MAX_CONCURRENT_SAVES = 1;
// How long a save waits to TRUNCATE its partition before emptying it with DELETE.
const TRUNCATE_LOCK_WAIT_MS = parseInt(process.env.TRUNCATE_LOCK_WAIT_MS, 10) || 2000;
let _activeSaves = 0;
const _saveWaiters = [];
// Background saves (the live-event name refresh) give way to an account being added
// (2026-12-10): during a bulk add of 7, its saves of a few thousand rows took 85-233 s
// each under memory pressure and held the one slot while added accounts waited 3.5 min.
// A background save starts only when no foreground save is running or queued and none
// has finished for BACKGROUND_QUIET_MS: a bulk add spends a few seconds fetching the next
// account's channels between saves, and that gap is where the refresh used to get in.
let _foregroundActive = 0;
let _lastForegroundAt = 0;
const BACKGROUND_QUIET_MS = parseInt(process.env.BACKGROUND_QUIET_MS, 10) || 60000;
const BACKGROUND_POLL_MS = parseInt(process.env.BACKGROUND_POLL_MS, 10) || 2000;
const _foregroundBusy = () => _foregroundActive > 0 || _saveWaiters.length > 0
    || Date.now() - _lastForegroundAt < BACKGROUND_QUIET_MS;
/** For a background save: resolves once no foreground save needs the slot. */
async function _waitForForegroundQuiet() {
    while (_foregroundBusy()) await new Promise((r) => setTimeout(r, BACKGROUND_POLL_MS));
}
const SAVE_WAIT_REPORT_MS = parseInt(process.env.SAVE_WAIT_REPORT_MS, 10) || 10000;
/**
 * @param {Function} [onWait] called every SAVE_WAIT_REPORT_MS while queued with
 *   { waitedMs, ahead } (saves running or queued in front of this one). A bulk
 *   add queues every account behind the first; without this the UI heard
 *   nothing for the whole wait (339 s on 2026-11-02) and its stall detector fired.
 */
async function _acquireSaveSlot(onWait, { background = false } = {}) {
    if (background) {
        // Background saves never queue in front of anyone: they wait for a quiet,
        // free slot (checked every BACKGROUND_POLL_MS) and take it only then.
        for (;;) {
            await _waitForForegroundQuiet();
            if (_activeSaves < MAX_CONCURRENT_SAVES) { _activeSaves += 1; return; }
            await new Promise((r) => setTimeout(r, BACKGROUND_POLL_MS));
        }
    }
    _foregroundActive += 1;
    _lastForegroundAt = Date.now();
    if (_activeSaves < MAX_CONCURRENT_SAVES) {
        _activeSaves += 1;
        return;
    }
    const t0 = Date.now();
    let waiter;
    const report = () => {
        const idx = _saveWaiters.indexOf(waiter);
        try { onWait({ waitedMs: Date.now() - t0, ahead: _activeSaves + Math.max(0, idx) }); } catch (_) {}
    };
    const queued = new Promise((resolve) => { waiter = resolve; _saveWaiters.push(resolve); });
    const timer = typeof onWait === 'function' ? setInterval(report, SAVE_WAIT_REPORT_MS) : null;
    if (timer) report();
    try {
        await queued;
    } finally {
        if (timer) clearInterval(timer);
    }
    _activeSaves += 1;
}

/**
 * "A channel save is running" for other processes: while any save is running or
 * queued here, one connection holds a SHARED advisory lock on SAVE_LOCK. The EPG
 * sync worker (workers/saveYield.js) checks pg_locks for it and holds off its
 * heavy steps (guide links, programme loads) until it is gone; on 2026-11-02 a
 * 27k-channel save that overlapped the sync's guide-links rebuild took 341 s,
 * and one that ran after it 34 s. It is only ever observed, never waited on, so
 * a save can never be delayed by it. It is also not HEAVY_LOCK: a save must
 * not queue behind a VOD catalog rebuild. The flag lingers SAVE_FLAG_LINGER_MS
 * after the last save so the gaps between a bulk add's accounts (fetching the
 * next one's channels) don't let the sync start a 10-minute step mid-add.
 * Best effort: if the connection can't be had the save goes ahead without it.
 */
const SAVE_LOCK = [7, 4243];
const SAVE_FLAG_LINGER_MS = parseInt(process.env.SAVE_FLAG_LINGER_MS, 10) || 30000;
let _saveFlagCount = 0;
let _saveFlag = null;        // Promise<client|null> while the lock is held
let _saveFlagLinger = null;
async function _raiseSaveFlag() {
    _saveFlagCount += 1;
    if (_saveFlagLinger) { clearTimeout(_saveFlagLinger); _saveFlagLinger = null; }
    if (!_saveFlag) {
        _saveFlag = (async () => {
            const c = await pool.connect();
            try {
                await c.query('SELECT pg_advisory_lock_shared($1, $2)', SAVE_LOCK);
                return c;
            } catch (e) {
                c.release();
                throw e;
            }
        })().catch((e) => {
            logger.warn(`[saveChannels] could not flag the save for the EPG sync: ${e.message}`);
            return null;
        });
    }
    await _saveFlag;
}
function _lowerSaveFlag() {
    _saveFlagCount = Math.max(0, _saveFlagCount - 1);
    if (_saveFlagCount > 0 || _saveFlagLinger) return;
    _saveFlagLinger = setTimeout(() => {
        _saveFlagLinger = null;
        if (_saveFlagCount > 0 || !_saveFlag) return;
        const held = _saveFlag;
        _saveFlag = null;
        held.then(async (c) => {
            if (!c) return;
            await c.query('SELECT pg_advisory_unlock_shared($1, $2)', SAVE_LOCK).catch(() => {});
            c.release();
        });
    }, SAVE_FLAG_LINGER_MS);
    if (_saveFlagLinger.unref) _saveFlagLinger.unref();
}

/**
 * Run fn while reporting `label` every SAVE_WAIT_REPORT_MS with the elapsed
 * seconds. The post-COPY steps of a save ran 279 s with nothing sent on
 * 2026-11-02; the UI's stall detector only resets on a changed message.
 */
async function _phase(onStatus, label, fn) {
    if (typeof onStatus !== 'function') return fn();
    const t0 = Date.now();
    const say = () => {
        const s = Math.round((Date.now() - t0) / 1000);
        try { onStatus(s >= 1 ? `${label} ${s} s` : label); } catch (_) {}
    };
    say();
    const timer = setInterval(say, SAVE_WAIT_REPORT_MS);
    try {
        return await fn();
    } finally {
        clearInterval(timer);
    }
}
/** Saves running or waiting for the slot (the search sync waits for these to finish). */
function savesInFlight() {
    return _activeSaves + _saveWaiters.length;
}

function _releaseSaveSlot({ background = false } = {}) {
    if (!background) {
        _foregroundActive = Math.max(0, _foregroundActive - 1);
        _lastForegroundAt = Date.now();
    }
    _activeSaves = Math.max(0, _activeSaves - 1);
    const next = _saveWaiters.shift();
    if (next) next();
}

/**
 * Save channels for a source.
 *
 * @param {Array}    channels  Channel objects to save.
 * @param {number}   sourceId  Source row id.
 * @param {Object}   [options]
 * @param {Function} [options.isCancelled]
 *   Predicate called between batches. When it returns true, saveChannels
 *   stops issuing more INSERTs and returns whatever it managed to save
 *   so far. Used by the refresh route to honor a Cancel click — the
 *   in-flight INSERT batch finishes (Postgres owns that, we can't kill
 *   a statement mid-flight) but the loop won't fire the remaining ~99
 *   batches. For a 54k-channel provider that's the difference between
 *   "cancelled but still chewing for 10 more minutes" and "stops within
 *   the next 2-5 seconds".
 */
async function saveChannels(channels, sourceId, options = {}) {
    const isCancelled = typeof options.isCancelled === 'function'
        ? options.isCancelled
        : () => false;
    const onProgress = typeof options.onProgress === 'function'
        ? options.onProgress
        : () => {};
    // Free-text status for the stretches with no row count: queued behind
    // another save, and the search-index / name-index steps after the COPY.
    const onStatus = typeof options.onStatus === 'function' ? options.onStatus : null;

    if (!channels || channels.length === 0) {
        return { saved: 0 };
    }

    // Wait for an open save slot before grabbing a pool client. This
    // is what keeps the pool from being exhausted during bulk refresh
    // — see MAX_CONCURRENT_SAVES at the top of this section. The
    // semaphore wraps the entire save (so the client lifetime is
    // serialised, not just queue-on-pool which can deadlock).
    await _raiseSaveFlag();
    try {
        const _saveWaitStart = Date.now();
        await _acquireSaveSlot(onStatus && (({ waitedMs, ahead }) => {
            const s = Math.round(waitedMs / 1000);
            onStatus(`Waiting for ${ahead === 1 ? 'another account' : `${ahead} other accounts`} to finish saving…${s ? ` ${s} s` : ''}`);
        }));
        if (Date.now() - _saveWaitStart > 100) {
            logger.info(`[saveChannels] Source ${sourceId}: waited ${Date.now() - _saveWaitStart}ms for save slot (active=${_activeSaves}, max=${MAX_CONCURRENT_SAVES})`);
        }
        try {
            return await _saveChannelsInner(channels, sourceId, options, isCancelled, onProgress, onStatus);
        } finally {
            _releaseSaveSlot();
        }
    } finally {
        _lowerSaveFlag();
    }
}

async function _saveChannelsInner(channels, sourceId, options, isCancelled, onProgress, onStatus) {
    if (!channels || channels.length === 0) {
        return { saved: 0 };
    }

    // Deduplicate channels by id (the source API occasionally returns
    // duplicates when a channel sits in multiple provider categories).
    const uniqueChannels = [];
    const seenIds = new Set();
    for (const channel of channels) {
        if (!seenIds.has(channel.id)) {
            seenIds.add(channel.id);
            uniqueChannels.push(channel);
        }
    }
    if (uniqueChannels.length < channels.length) {
        logger.warn(`Removed ${channels.length - uniqueChannels.length} duplicate channels for source ${sourceId}`);
    }

    const total = uniqueChannels.length;
    const saveStartedAt = Date.now();

    // Strategy (post-migration 032):
    //   * iptv_channels is LIST-partitioned by source_id. Each source
    //     gets its own partition table iptv_channels_p_<id>.
    //   * Refresh becomes TRUNCATE the partition (instant, no dead
    //     tuples) then COPY the new rows into it (Postgres' fastest
    //     bulk-insert path, ~1.7x faster than UNNEST INSERT, ~8x
    //     faster than multi-VALUES INSERT per Tiger Data benchmarks).
    //   * AccessExclusiveLock is scoped to this partition only —
    //     refreshing one source does NOT block reads of other sources.
    //   * No global index drop/rebuild needed; the partition's
    //     indexes were emptied by TRUNCATE so re-populating them via
    //     COPY runs at full speed.
    //
    // The whole flow is one transaction so a refresh either fully
    // replaces the source's channels or leaves the previous data
    // intact. No half-loaded states.
    await ensureChannelsPartition(sourceId);
    const partitionName = `iptv_channels_p_${parseInt(sourceId, 10)}`;

    if (isCancelled()) return { saved: 0, cancelled: true };

    const client = await pool.connect();
    let savedCount = 0;
    try {
        await client.query('BEGIN');
        // Ingesting a source's channel list is a bulk load, not an OLTP
        // query, and it legitimately outlives the pool's 30s statement_timeout
        // on a large provider or a busy disk. Measured on this machine: an
        // 11,430-channel source was killed at 87% ("canceling statement due to
        // statement timeout") and rolled back, leaving the source row saved
        // with zero channels and no error recorded against it — the UI then
        // showed an Active account with nothing in it, and stream testing
        // failed with "No channels found". A 3,147-channel source added a
        // minute later survived at 28.0s, i.e. purely by being smaller.
        //
        // SET LOCAL, not SET: this is inside a transaction, so it reverts on
        // COMMIT/ROLLBACK and cannot ride the connection back into the pool.
        await client.query(
            `SET LOCAL statement_timeout = ${parseInt(process.env.CHANNEL_INGEST_TIMEOUT_MS, 10) || 10 * 60 * 1000}`
        );
        // TRUNCATE needs ACCESS EXCLUSIVE on the partition, so any open read of
        // iptv_channels makes it wait: on 2026-11-03 another client's 4-minute
        // transaction of ILIKE scans over every partition held a save for 210 s.
        // Wait briefly, then empty the partition with DELETE, which readers
        // don't block (they see the old rows until this commits).
        let truncated = true;
        await client.query('SAVEPOINT empty_partition');
        try {
            await client.query(`SET LOCAL lock_timeout = ${TRUNCATE_LOCK_WAIT_MS}`);
            await client.query(`TRUNCATE TABLE ${partitionName}`);
            await client.query('RELEASE SAVEPOINT empty_partition');
        } catch (e) {
            if (e.code !== '55P03') throw e; // lock_not_available
            await client.query('ROLLBACK TO SAVEPOINT empty_partition');
            await client.query(`DELETE FROM ${partitionName}`);
            truncated = false;
            logger.info(`[saveChannels] Source ${sourceId}: its channels were being read; replaced them with DELETE instead of waiting for TRUNCATE`);
        }
        await client.query('SET LOCAL lock_timeout = 0');

        // Pump GIN bulk-load knobs for this transaction. We can't
        // drop the partition's GIN index (its parent partitioned
        // index idx_iptv_channels_name_trgm owns it and rejects the
        // DROP) so instead we lean on
        // GIN's pending-list mechanism: with fastupdate=on (default),
        // every insert lands in a small TID-list buffer and only
        // gets folded into the main GIN structure when the buffer
        // fills. The default 4MB limit triggers a flush every
        // ~25k rows of trgm tokens — way too often for a 50k-row
        // COPY. Cranking the limit lets the entire COPY accumulate
        // into the pending list, and we explicitly flush once at
        // the end via gin_clean_pending_list().
        //
        // maintenance_work_mem also bumps because the flush itself
        // benefits from more sort space, and any incidental index
        // operations in this txn get the same headroom.
        await client.query(`SET LOCAL maintenance_work_mem = '512MB'`);
        await client.query(`SET LOCAL gin_pending_list_limit = '256MB'`);

        const trgmIdxName = `${partitionName}_name_idx1`;

        // COPY uses text format with tab delimiter and \N as the NULL
        // marker. FREEZE eligibility: TRUNCATE-then-COPY in the same
        // transaction satisfies the "table created or truncated in
        // current subtransaction" rule, so the rows are written
        // pre-frozen — no WAL for the data itself (only catalog +
        // visibility map), and no first-VACUUM cost later to mark
        // all-visible.
        const copyStream = client.query(copyFrom(
            `COPY ${partitionName} (
                channel_id, source_id, name, stream_url, logo_url, category,
                tvg_id, tvg_name, group_title, source_type, source_username,
                source_password, source_url, source_mac
            ) FROM STDIN WITH (FORMAT text${truncated ? ', FREEZE' : ''})`
        ));

        // Stream rows via the shared crash-safe helper. It handles
        // pg-copy-streams' mid-COPY-error race (the
        // "Cannot read properties of null (reading 'stream')"
        // crash that hit us in vodIngest) and bounds the per-write
        // listener count so giant saves don't trip
        // MaxListenersExceededWarning.
        const sourceIdStr = String(parseInt(sourceId, 10));
        let progressIdx = 0;
        const toCopyRow = (c) => {
            // Bump progress + cancellation check on every row pulled
            // from the iterator. This stays inside the helper's
            // backpressure-aware loop so the COPY can pause cleanly.
            if (isCancelled()) {
                throw new Error('__SAVE_CHANNELS_CANCELLED__');
            }
            progressIdx += 1;
            if (progressIdx % 5000 === 0) {
                const pct = Math.floor((progressIdx / total) * 100);
                const elapsedSec = ((Date.now() - saveStartedAt) / 1000).toFixed(1);
                logger.info(
                    `[saveChannels] Source ${sourceId}: ${progressIdx}/${total} (${pct}%, ${elapsedSec}s)`
                );
                onProgress({ saved: progressIdx, total });
            }
            const groupTitle = c.groupTitle || c.group_title || '';
            return [
                c.id,
                sourceIdStr,
                c.name,
                c.url,
                c.logo,
                c.category || groupTitle,
                c.tvgId || c.tvg_id || '',
                c.tvgName || c.tvg_name || c.name || '',
                groupTitle,
                c.source_type,
                c.source_username,
                c.source_password,
                c.source_url,
                c.source_mac
            ].map(tabEscape).join('\t') + '\n';
        };

        await streamRowsToCopy(copyStream, uniqueChannels, toCopyRow);
        savedCount = total;

        // The search shadow (iptv_channels_search, migration 033) is no longer
        // rebuilt here. It was ~75% of a save (16 s of 21 s for 32k channels on
        // a quiet machine, 140 s on a busy one; 2026-11-02), and a bulk add of
        // one panel rebuilt the same names over and over. The account is queued
        // below, in this transaction, and services/channelSearchSync.js
        // rebuilds queued accounts in batches once saves go quiet.

        // Flush the partition's GIN pending list once. (Its English
        // tsvector GIN was dropped in migration 073: no query used it,
        // and it was ~60% of the copy's work.) All the COPY inserts
        // have been queued into the pending list (because gin_pending_list_limit was
        // bumped to 256MB above) — gin_clean_pending_list folds them
        // into the main GIN structure in a single batched pass, which
        // is materially faster than the dribble of small flushes
        // that would have happened with the 4MB default limit.
        //
        // If the index doesn't exist on this partition for some
        // reason (older schema, custom drop), the catalog lookup
        // means we just skip the flush rather than erroring the
        // transaction.
        await _phase(onStatus, 'Building channel search…', () => client.query(
            `SELECT gin_clean_pending_list(c.oid)
               FROM pg_class c
              WHERE c.relkind = 'i'
                AND c.relname = $1`,
            [trgmIdxName]
        ));

        // Update the source row's refresh stats, and queue its search rows,
        // inside the same transaction so both commit with the channel data.
        await _phase(onStatus, 'Finishing up…', async () => {
            await client.query(
                `UPDATE iptv_sources
                    SET channel_count            = $1,
                        last_refresh_attempt     = CURRENT_TIMESTAMP,
                        last_successful_refresh  = CURRENT_TIMESTAMP,
                        last_refresh_status      = 'success',
                        last_refresh_error       = NULL,
                        failure_count            = 0
                  WHERE id = $2`,
                [savedCount, sourceId]
            );
            await client.query(
                `INSERT INTO channel_search_pending (source_id) VALUES ($1)
                 ON CONFLICT (source_id) DO UPDATE SET queued_at = now()`,
                [sourceId]
            );
        });

        await client.query('COMMIT');
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch (_) {}
        if (err && err.message === '__SAVE_CHANNELS_CANCELLED__') {
            logger.info(`[saveChannels] Source ${sourceId}: cancelled — transaction rolled back`);
            return { saved: 0, cancelled: true };
        }
        throw err;
    } finally {
        client.release();
    }

    // Lazy: channelSearchSync requires this module.
    require('../channelSearchSync').notify();

    const elapsedSec = ((Date.now() - saveStartedAt) / 1000).toFixed(1);
    logger.info(
        `[saveChannels] Source ${sourceId}: ${savedCount} channels saved in ${elapsedSec}s via TRUNCATE+COPY`
    );
    onProgress({ saved: savedCount, total });
    return { saved: savedCount };
}

module.exports = {
    SAVE_LOCK,
    saveChannels,
    savesInFlight,
    _acquireSaveSlot,
    _releaseSaveSlot,
    _waitForForegroundQuiet,
    _raiseSaveFlag,
    _lowerSaveFlag,
};
