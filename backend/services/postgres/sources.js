// IPTV source rows and their iptv_channels partitions.
const logger = require('../../utils/logger');
const { queryWithRetry, transaction } = require('./core');

// ============================================================================
// IPTV Source Operations
// ============================================================================

const dns = require('dns').promises;

/**
 * Lookup server location from IP address using free ip-api.com service
 * @param {string} url - The server URL
 * @returns {Promise<{country: string, city: string} | null>}
 */
async function lookupServerLocation(url) {
    try {
        const urlObj = new URL(url.startsWith('http') ? url : `http://${url}`);
        let hostname = urlObj.hostname;

        const ipRegex = /^(\d{1,3}\.){3}\d{1,3}$/;
        let ip = hostname;

        if (!ipRegex.test(hostname)) {
            try {
                const addresses = await dns.resolve4(hostname);
                if (addresses && addresses.length > 0) {
                    ip = addresses[0];
                }
            } catch (dnsError) {
                logger.warn(`DNS lookup failed for ${hostname}: ${dnsError.message}`);
                return null;
            }
        }

        const axios = require('axios');
        const response = await axios.get(`http://ip-api.com/json/${ip}?fields=status,country,city`, {
            timeout: 5000
        });

        if (response.data && response.data.status === 'success') {
            return {
                country: response.data.country || null,
                city: response.data.city || null
            };
        }
        return null;
    } catch (error) {
        logger.warn(`Failed to lookup server location: ${error.message}`);
        return null;
    }
}

async function saveSource(sourceData) {
    // Remove id if present - we use database-generated IDs only
    const { id, ...cleanSourceData } = sourceData;

    const {
        user_id, session_id, name, type, url, username, password, mac_address,
        exp_date, max_connections, active_connections, account_status, is_trial, account_created_at
    } = cleanSourceData;

    // Check for existing source
    let checkQuery;
    let checkParams;

    if (type === 'stalker') {
        checkQuery = `
            SELECT id FROM iptv_sources
            WHERE user_id = $1 AND type = 'stalker' AND url = $2 AND mac_address = $3
        `;
        checkParams = [user_id, url, mac_address];
    } else if (type === 'xtream') {
        checkQuery = `
            SELECT id FROM iptv_sources
            WHERE user_id = $1 AND type = 'xtream' AND url = $2 AND username = $3
        `;
        checkParams = [user_id, url, username];
    } else {
        checkQuery = `
            SELECT id FROM iptv_sources
            WHERE user_id = $1 AND type = $2 AND url = $3
        `;
        checkParams = [user_id, type, url];
    }

    const existing = await queryWithRetry(checkQuery, checkParams);

    if (existing.rows.length > 0) {
        // Update existing source with account info
        const updateQuery = `
            UPDATE iptv_sources
            SET name = $1,
                exp_date = $2,
                max_connections = $3,
                active_connections = $4,
                account_status = $5,
                is_trial = $6,
                account_created_at = $7,
                last_refreshed = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $8
            RETURNING *
        `;
        const result = await queryWithRetry(updateQuery, [
            name, exp_date, max_connections, active_connections,
            account_status, is_trial, account_created_at, existing.rows[0].id
        ]);
        return result.rows[0];
    } else {
        // Insert new source - lookup server location first
        let server_country = null;
        let server_city = null;

        if (url) {
            try {
                const location = await lookupServerLocation(url);
                if (location) {
                    server_country = location.country;
                    server_city = location.city;
                    logger.info(`Found server location for new source: ${server_city}, ${server_country}`);
                }
            } catch (locErr) {
                logger.warn(`Location lookup failed for new source: ${locErr.message}`);
            }
        }

        const insertQuery = `
            INSERT INTO iptv_sources (
                user_id, session_id, name, type, url, username, password, mac_address,
                exp_date, max_connections, active_connections, account_status, is_trial, account_created_at,
                server_country, server_city
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
            RETURNING *
        `;
        const result = await queryWithRetry(insertQuery, [
            user_id, session_id, name, type, url, username, password, mac_address,
            exp_date, max_connections, active_connections, account_status, is_trial, account_created_at,
            server_country, server_city
        ]);
        const newSource = result.rows[0];
        // Provision the iptv_channels partition for this source so
        // the first saveChannels can TRUNCATE+COPY into it directly
        // rather than landing rows in the DEFAULT partition.
        try {
            await ensureChannelsPartition(newSource.id);
        } catch (e) {
            logger.warn(`[saveSource] failed to provision partition for new source ${newSource.id}: ${e.message}`);
        }
        return newSource;
    }
}

async function getUserSources(userId, sessionId) {
    const query = `
        SELECT s.*
        FROM iptv_sources s
        WHERE s.user_id = $1 OR s.session_id = $2
        ORDER BY s.created_at DESC
    `;
    const result = await queryWithRetry(query, [userId, sessionId]);
    return result.rows;
}

async function deleteSource(sourceId, userId) {
    const query = 'DELETE FROM iptv_sources WHERE id = $1 AND user_id = $2 RETURNING id';
    const result = await queryWithRetry(query, [sourceId, userId]);
    const ok = result.rowCount > 0;
    // Drop the iptv_channels partition for this source. CASCADE on
    // the FK already removed the rows; this removes the now-empty
    // partition table so we don't accumulate orphan partitions.
    if (ok) {
        try {
            await dropChannelsPartition(sourceId);
        } catch (e) {
            logger.warn(`[deleteSource] failed to drop partition for source ${sourceId}: ${e.message}`);
        }
    }
    return ok;
}

// ============================================================================
// iptv_channels partition lifecycle
//
// iptv_channels is LIST-partitioned by source_id (migration 032).
// Every IPTV source gets its own partition, which enables:
//   - TRUNCATE ... ONLY  for instant per-source wipe (no dead tuples)
//   - COPY into partition for the fastest bulk-insert path
//   - per-source lock scope: refreshing source A can't block reads
//     of source B
//
// The app is responsible for creating/dropping partitions alongside
// iptv_sources rows. A DEFAULT partition catches any source_id that
// somehow gets inserted before a partition is provisioned.
// ============================================================================

async function ensureChannelsPartition(sourceId) {
    const id = parseInt(sourceId, 10);
    if (!Number.isFinite(id)) {
        throw new Error(`ensureChannelsPartition: invalid sourceId ${sourceId}`);
    }
    const partitionName = `iptv_channels_p_${id}`;
    const attached = () => queryWithRetry(
        `SELECT 1 FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
          WHERE i.inhparent = 'iptv_channels'::regclass AND c.relname = $1`,
        [partitionName]
    ).then((r) => r.rows.length > 0);
    if (await attached()) return partitionName;

    // CREATE TABLE ... PARTITION OF takes ACCESS EXCLUSIVE on iptv_channels.
    // A running save holds ACCESS SHARE on the parent for its whole TRUNCATE +
    // COPY transaction (a minute or more on a big account), so the CREATE
    // queued behind it and, while queued, blocked every new channel read:
    // 9.7 s and 7.9 s "Slow query" during a bulk add on 2026-11-02.
    // A separate table attached afterwards needs only SHARE UPDATE EXCLUSIVE on
    // the parent, which no read or write conflicts with (PG docs, "Partition
    // Maintenance"). ATTACH builds the parent's indexes, constraints, FK and
    // row triggers on the new table itself, with the same names PARTITION OF
    // gives them (saveChannels flushes the GIN indexes by name), and on an
    // empty table that is instant.
    // It does take ACCESS EXCLUSIVE on the (empty) DEFAULT partition, which
    // every read not pruned at plan time touches, so each attempt waits at
    // most lock_timeout and backs off: a queued attempt never stalls readers
    // for longer than that.
    // One transaction per attempt, so a failed attempt leaves no stray table.
    // sourceId is a sanitized integer (parseInt above), so direct
    // interpolation is safe; LIST partition values can't be bind parameters.
    const attempts = parseInt(process.env.PARTITION_ATTACH_ATTEMPTS, 10) || 60;
    for (let attempt = 1; ; attempt++) {
        const last = attempt >= attempts;
        try {
            await transaction(async (client) => {
                if (!last) await client.query(`SET LOCAL lock_timeout = '2s'`);
                await client.query(
                    `CREATE TABLE ${partitionName} (LIKE iptv_channels INCLUDING ALL EXCLUDING INDEXES)`
                );
                await client.query(
                    `ALTER TABLE iptv_channels ATTACH PARTITION ${partitionName} FOR VALUES IN (${id})`
                );
            });
            break;
        } catch (e) {
            // Created by someone else in the meantime (the source row and the
            // first save both ensure the partition).
            if (await attached().catch(() => false)) return partitionName;
            if (e.code !== '55P03' || last) throw e;
            await new Promise((r) => setTimeout(r, 1000 + Math.floor(Math.random() * 2000)));
        }
    }
    logger.info(`Created partition ${partitionName} for source ${id}`);
    return partitionName;
}

async function dropChannelsPartition(sourceId) {
    const id = parseInt(sourceId, 10);
    if (!Number.isFinite(id)) return;
    const partitionName = `iptv_channels_p_${id}`;
    // DROP TABLE IF EXISTS — safe whether or not the partition was
    // ever created (e.g. a source that was added but never refreshed).
    await queryWithRetry(`DROP TABLE IF EXISTS ${partitionName}`);
    // Mirror the cleanup into the search shadow (migration 033). The
    // shadow has no FK to iptv_sources so the rows would otherwise
    // become orphaned and pollute future search results.
    try {
        await queryWithRetry(
            `DELETE FROM iptv_channels_search WHERE source_id = $1`,
            [id]
        );
    } catch (e) {
        logger.warn(`[dropChannelsPartition] failed to purge search shadow for source ${id}: ${e.message}`);
    }
}

module.exports = {
    lookupServerLocation,
    saveSource,
    getUserSources,
    deleteSource,
    ensureChannelsPartition,
    dropChannelsPartition,
};
