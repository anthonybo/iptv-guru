// Partial category replacement, per-category counts, the distinct-name table,
// and marking accounts whose channels were never saved.
const logger = require('../../utils/logger');
const { queryWithRetry, transaction } = require('./core');
const { ensureChannelsPartition } = require('./sources');
const { _acquireSaveSlot, _releaseSaveSlot, _raiseSaveFlag, _lowerSaveFlag, _waitForForegroundQuiet } = require('./channelSave');

// Names longer than this stay out of iptv_channel_names and its expansion
// index (migration 056): a btree entry is capped near 2.7kB, and one oversize
// key would fail the insert. Real channel names average 24 bytes.
/**
 * Replace only some categories of one source's channels: the event-listings
 * refresher re-fetches a source's sports/event categories (per-game channels
 * the provider renames daily) without the TRUNCATE+COPY of its whole list.
 * Rows in other categories are untouched. Same save slot as saveChannels, so
 * it never runs beside a full save, and the search copy and distinct-name
 * table are kept in step for the replaced categories.
 *
 * @param {number} sourceId
 * @param {string[]} groupTitles  categories being replaced (all of them, even
 *                                ones that came back empty)
 * @param {object[]} channels     rows in saveChannels' shape
 * @returns {{ saved: number, removed: number }}
 */
// pg_advisory_xact_lock(SEARCH_ROWS_LOCK, source_id): held while an account's
// iptv_channels_search rows are rewritten, by replaceChannelGroups and by the
// batched rebuild in channelSearchSync, so the two never interleave on one account.
const SEARCH_ROWS_LOCK = 8;

/**
 * Recount these accounts' channels per category into iptv_source_categories
 * (migration 075), which the Channels page's category list reads. Runs in the
 * caller's transaction, after its channels are written.
 */
async function recountSourceCategories(client, sourceIds) {
    await client.query('DELETE FROM iptv_source_categories WHERE source_id = ANY($1::int[])', [sourceIds]);
    await client.query(
        `INSERT INTO iptv_source_categories (source_id, category, channel_count)
         SELECT source_id, category, COUNT(*) FROM iptv_channels
          WHERE source_id = ANY($1::int[]) AND category IS NOT NULL AND category <> ''
          GROUP BY source_id, category`,
        [sourceIds]
    );
}

// `background`: the live-event refresh. It gives way to accounts being added (see
// BACKGROUND_QUIET_MS in channelSave.js), and doesn't raise the save flag while it waits.
async function replaceChannelGroups(sourceId, groupTitles, channels, { background = false } = {}) {
    if (!Array.isArray(groupTitles) || groupTitles.length === 0) return { saved: 0, removed: 0 };
    if (background) await _waitForForegroundQuiet();
    await _raiseSaveFlag();
    await _acquireSaveSlot(null, { background });
    try {
        await ensureChannelsPartition(sourceId);
        const partitionName = `iptv_channels_p_${parseInt(sourceId, 10)}`;
        const seen = new Set();
        const rows = (channels || []).filter((c) => c && c.id && c.name && !seen.has(c.id) && seen.add(c.id));
        let removed = 0;
        await transaction(async (client) => {
            await client.query('SET LOCAL statement_timeout = 120000');
            await client.query('SELECT pg_advisory_xact_lock($1, $2)', [SEARCH_ROWS_LOCK, parseInt(sourceId, 10)]);
            const del = await client.query(
                `DELETE FROM ${partitionName} WHERE group_title = ANY($1::text[])`,
                [groupTitles]
            );
            removed = del.rowCount;
            const COLS = 14;
            for (let i = 0; i < rows.length; i += 500) {
                const chunk = rows.slice(i, i + 500);
                const params = [];
                const values = chunk.map((c, j) => {
                    const g = c.groupTitle || c.group_title || '';
                    params.push(
                        c.id, parseInt(sourceId, 10), c.name, c.url, c.logo || '', c.category || g,
                        c.tvgId || c.tvg_id || '', c.tvgName || c.tvg_name || c.name || '', g,
                        c.source_type, c.source_username, c.source_password, c.source_url, c.source_mac
                    );
                    const b = j * COLS;
                    return `(${Array.from({ length: COLS }, (_, k) => `$${b + k + 1}`).join(', ')})`;
                });
                await client.query(
                    `INSERT INTO ${partitionName} (
                        channel_id, source_id, name, stream_url, logo_url, category,
                        tvg_id, tvg_name, group_title, source_type, source_username,
                        source_password, source_url, source_mac
                    ) VALUES ${values.join(', ')}
                    ON CONFLICT DO NOTHING`,
                    params
                );
            }
            await client.query(
                `DELETE FROM iptv_channels_search WHERE source_id = $1 AND group_title = ANY($2::text[])`,
                [sourceId, groupTitles]
            );
            await client.query(
                `INSERT INTO iptv_channels_search
                     (source_id, channel_id, user_id, name, logo_url, stream_url, tvg_id, group_title)
                 SELECT c.source_id, c.channel_id, s.user_id, c.name, c.logo_url, c.stream_url,
                        c.tvg_id, c.group_title
                   FROM ${partitionName} c
                   JOIN iptv_sources s ON s.id = c.source_id
                  WHERE c.group_title = ANY($1::text[])`,
                [groupTitles]
            );
            await recountSourceCategories(client, [parseInt(sourceId, 10)]);
        });
        await addChannelNames(sourceId);
        return { saved: rows.length, removed };
    } finally {
        _releaseSaveSlot({ background });
        _lowerSaveFlag();
    }
}

const CHANNEL_NAME_MAX_BYTES = 2000;

/**
 * Add a source's channel names to iptv_channel_names (migration 056), the
 * distinct-name table search-channel matches against.
 *
 * Runs AFTER saveChannels commits, in its own short transaction. Inside the
 * save it would hold name locks for the whole COPY, so two sources refreshing
 * at once would queue on every name they share. Best-effort: a failure only
 * means those names are missing until the weekly reconcileChannelNames, so it
 * logs and never throws. Inserting in name order keeps two concurrent inserts
 * from deadlocking on each other's keys.
 *
 * Only names not already there go to the INSERT. Sending every name and
 * letting ON CONFLICT drop the duplicates made Postgres read the existing
 * row of each one to confirm the conflict: measured 25-55 s for 32k names
 * with a cold cache. NOT EXISTS answers from the primary key alone (an
 * index-only scan): 0.19 s for the same 31k names. The names come from the
 * account's own partition, which the save just wrote (index-only, all-visible).
 * `client` runs it inside the caller's transaction (tests).
 */
async function addChannelNames(sourceId, { client: outer } = {}) {
    const t0 = Date.now();
    // Postgres sometimes checked each name through the trigram search index
    // instead of the primary key: 2026-11-25, 4-5 minutes per account (a
    // stale estimate guessed 2,158 names for 48,458), holding the save slot
    // while bulk adds waited. A trigram (GIN) index is only usable through a
    // bitmap scan, so turning those off for this statement leaves the primary
    // key; giving the owner as a value lets it match on both key columns.
    const insertNew = async (client) => {
        await client.query('SET LOCAL enable_bitmapscan = off');
        const owner = await client.query('SELECT user_id FROM iptv_sources WHERE id = $1', [sourceId]);
        const userId = owner.rows[0]?.user_id;
        if (userId == null) return 0;
        const r = await client.query(
            `INSERT INTO iptv_channel_names (user_id, name)
             SELECT $2::int, c.name
               FROM (SELECT DISTINCT name FROM iptv_channels
                      WHERE source_id = $1 AND octet_length(name) <= ${CHANNEL_NAME_MAX_BYTES}) c
              WHERE NOT EXISTS (SELECT 1 FROM iptv_channel_names x
                                 WHERE x.user_id = $2::int AND x.name = c.name)
              ORDER BY 2
             ON CONFLICT DO NOTHING`,
            [sourceId, userId]
        );
        return r.rowCount;
    };
    try {
        const added = outer ? await insertNew(outer) : await transaction(async (client) => {
            await client.query(`SET LOCAL statement_timeout = ${parseInt(process.env.CHANNEL_NAMES_TIMEOUT_MS, 10) || 5 * 60 * 1000}`);
            return insertNew(client);
        });
        logger.info(`[saveChannels] Source ${sourceId}: ${added} new channel name(s) indexed in ${Date.now() - t0}ms`);
        return added;
    } catch (e) {
        logger.warn(`[saveChannels] Source ${sourceId}: channel-name index update failed (weekly reconcile will catch up): ${e.message}`);
        return 0;
    }
}

/**
 * Record that a load fetched an account's channels but could not save them.
 * The add path used to log this and report the load complete: on 2026-10-27 a
 * statement timeout left account 733 with no channels, shown as Done, and it
 * sat empty for a week. The row now shows as failing, with the reason.
 */
async function markSourceSaveFailed(sourceId, message) {
    await queryWithRetry(
        `UPDATE iptv_sources
            SET last_refresh_status = 'error',
                last_refresh_error = $2,
                last_refresh_attempt = CURRENT_TIMESTAMP,
                failure_count = COALESCE(failure_count, 0) + 1,
                last_failure_time = CURRENT_TIMESTAMP
          WHERE id = $1`,
        [sourceId, String(message).slice(0, 1000)]
    );
}

/**
 * At startup, mark accounts whose add died before their channels were saved.
 * A load lives in this process's memory, so a restart mid-add leaves the
 * account row with no channels and no error (accounts 713, 714, 761, 762).
 * Nothing can still be loading at startup, so any such row is abandoned; it
 * then shows as failing with the reason, and a refresh loads it.
 */
async function flagUnloadedSources() {
    const r = await queryWithRetry(
        `UPDATE iptv_sources
            SET last_refresh_status = 'error',
                last_refresh_error = 'Its channel list was never saved: the add was interrupted. Refresh this account to load it.',
                last_refresh_attempt = COALESCE(last_refresh_attempt, CURRENT_TIMESTAMP)
          WHERE last_successful_refresh IS NULL
            AND last_refresh_status IS NULL
            AND COALESCE(channel_count, 0) = 0
            AND created_at < NOW() - INTERVAL '2 minutes'
          RETURNING id`
    );
    if (r.rowCount) logger.warn(`[startup] ${r.rowCount} account(s) never got their channels (add interrupted): ${r.rows.map((x) => x.id).join(', ')}`);
    return r.rows.map((x) => x.id);
}

module.exports = {
    SEARCH_ROWS_LOCK,
    CHANNEL_NAME_MAX_BYTES,
    recountSourceCategories,
    replaceChannelGroups,
    addChannelNames,
    markSourceSaveFailed,
    flagUnloadedSources,
};
