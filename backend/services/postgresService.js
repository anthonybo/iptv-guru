/**
 * PostgreSQL Database Service
 * Replaces iptvDatabaseService.js for production scalability
 */

const { Pool } = require('pg');
// pg-copy-streams is maintained by the node-postgres author; provides
// the COPY FROM / TO streaming interface that node-pg itself doesn't
// expose. Used by saveChannels for bulk-loading channel rows into a
// source's partition — the fastest Postgres ingest path.
const { from: copyFrom } = require('pg-copy-streams');
const { tabEscape, streamRowsToCopy } = require('../utils/pgCopyHelpers');
const logger = require('../utils/logger');

// Connection pool configuration
const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT) || 5432,
    database: process.env.POSTGRES_DB || 'iptvguru',
    user: process.env.POSTGRES_USER || 'iptvguru',
    password: process.env.POSTGRES_PASSWORD,
    max: parseInt(process.env.POSTGRES_MAX_CONNECTIONS) || 50,
    min: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    // Keep pooled sockets alive through NAT/firewall idle timeouts and notice
    // a server that went away. Note this is the CLIENT half only — it cannot
    // help when the client is the side that dies, which is the orphaned-backend
    // case; that needs server-side `tcp_keepalives_*`, set per-connection on
    // the long-running VOD catalog rebuild (see vodCatalogService.refresh).
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    // 30s cap for normal (OLTP) queries. A 10-minute timeout let a single
    // slow query hog a pooled connection for 10 min — under load they piled
    // up and saturated the DB (movies/search/genres all hung). Bulk jobs
    // (migrations, ingest, index builds) run on dedicated connections and
    // raise this with `SET statement_timeout` as needed.
    statement_timeout: parseInt(process.env.POSTGRES_STATEMENT_TIMEOUT_MS) || 30000,
    ssl: process.env.NODE_ENV === 'production' ? {
        rejectUnauthorized: false
    } : false
});

// Pool error handling
pool.on('error', (err, client) => {
    logger.error('Unexpected error on idle PostgreSQL client:', err);
});

pool.on('connect', (client) => {
    logger.debug('New PostgreSQL client connected');
});

pool.on('remove', (client) => {
    logger.debug('PostgreSQL client removed from pool');
});

/**
 * Execute query with retry logic
 * @param {string} query - SQL query
 * @param {Array} params - Query parameters
 * @param {number} retries - Number of retries remaining
 * @returns {Promise<Object>} Query result
 */
async function queryWithRetry(query, params = [], retries = 3) {
    try {
        const start = Date.now();
        const result = await pool.query(query, params);
        const duration = Date.now() - start;

        // Don't warn about slow bulk INSERT/DELETE operations - they're expected during channel refresh
        const isBulkOperation = query.trim().toUpperCase().startsWith('INSERT') ||
                                 query.trim().toUpperCase().startsWith('DELETE');

        // Include the SQL preview in the warning. The previous version
        // stripped query info to keep the log line short, but then any
        // sustained slow-query storm (e.g. 944/day) was completely
        // un-diagnosable from the logs alone. A 120-char preview is
        // plenty to identify the call site without bloating the logs.
        if (duration > 1000 && !isBulkOperation) {
            const preview = query.replace(/\s+/g, ' ').trim().substring(0, 120);
            logger.warn(`Slow query (${duration}ms): ${preview}${query.length > 120 ? '…' : ''}`);
        }

        return result;
    } catch (error) {
        if (retries > 0 && (error.code === 'ECONNREFUSED' || error.code === '57P03')) {
            logger.warn(`Query failed, retrying... (${retries} attempts left)`, { error: error.message });
            await new Promise(resolve => setTimeout(resolve, 100 * (4 - retries))); // Exponential backoff
            return queryWithRetry(query, params, retries - 1);
        }
        throw error;
    }
}

/**
 * Execute transaction
 * @param {Function} callback - Async function that receives client
 * @returns {Promise<any>} Result from callback
 */
async function transaction(callback) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await callback(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

/**
 * Health check
 */
async function healthCheck() {
    try {
        const result = await pool.query('SELECT NOW()');
        return {
            status: 'healthy',
            timestamp: result.rows[0].now,
            poolSize: pool.totalCount,
            idleConnections: pool.idleCount,
            waitingClients: pool.waitingCount
        };
    } catch (error) {
        return {
            status: 'unhealthy',
            error: error.message
        };
    }
}

/**
 * Close all connections
 */
async function close() {
    await pool.end();
    logger.info('PostgreSQL connection pool closed');
}

// ============================================================================
// Startup resilience: readiness gate + cache prewarm
// ============================================================================

// Memoized so multiple boot-time callers share one probe.
let _readyPromise = null;

/**
 * Resolve once Postgres accepts connections.
 *
 * Polls `SELECT 1` directly on the pool — NOT queryWithRetry: that has its own
 * short 3-attempt loop and emits "Query failed, retrying..." + slow-query
 * warnings, which would double-log and fight this loop's cadence. Here any
 * thrown error simply means "not ready yet" (ECONNREFUSED, 57P03 'the database
 * system is starting up', connect timeout, ...), so we keep polling until
 * `timeoutMs` elapses. Memoized so concurrent awaiters share one in-flight
 * probe. Intended for a one-time startup gate — never the request hot path.
 */
function waitForReady(timeoutMs = 120000) {
    if (_readyPromise) return _readyPromise;
    _readyPromise = (async () => {
        const start = Date.now();
        let attempt = 0;
        let lastErr = null;
        let lastLogged = 0;
        logger.info(`[startup] Waiting for PostgreSQL to accept connections (timeout ${Math.round(timeoutMs / 1000)}s)...`);
        while (Date.now() - start < timeoutMs) {
            attempt += 1;
            try {
                await pool.query('SELECT 1');
                logger.info(`[startup] PostgreSQL ready after ${((Date.now() - start) / 1000).toFixed(1)}s (${attempt} attempt${attempt === 1 ? '' : 's'})`);
                return;
            } catch (err) {
                lastErr = err;
                // Sparse: at most one line every ~10s while waiting.
                if (Date.now() - lastLogged > 10000) {
                    lastLogged = Date.now();
                    logger.warn(`[startup] PostgreSQL not ready yet (code=${err.code || 'n/a'}): ${err.message}`);
                }
                await new Promise((r) => setTimeout(r, 1500));
            }
        }
        _readyPromise = null; // let a later caller retry if the deadline lapsed
        throw new Error(`PostgreSQL not ready after ${(timeoutMs / 1000).toFixed(0)}s: ${lastErr ? lastErr.message : 'unknown'}`);
    })();
    return _readyPromise;
}

/**
 * Warm the buffer / OS cache for the channel-search hot path.
 *
 * A Postgres restart flushes its cache, so the first interactive search after a
 * restart is a slow cold read (hundreds of scattered heap reads) that can blow
 * past the search endpoint's statement_timeout and return empty. This pulls the
 * search table + its indexes back into cache. Best-effort: never throws, each
 * relation independent, indexes first (small, most impactful) and the search
 * heap last. Deliberately EXCLUDES the large movie_streams heap.
 */
/**
 * One disk-heavy job at a time, across every process (the web server and the EPG sync
 * worker): catalog rebuilds, EPG parsing, the startup pre-warm, enrichment, the match
 * warmer. On 2026-10-29 several ran at once on a laptop that was already swapping, and
 * each made the others (and the whole machine) crawl. A Postgres advisory lock, so a
 * crashed holder releases it with its connection.
 *   wait: true   queue behind the current job (polls every 5 s, up to maxWaitMs)
 *   wait: false  skip this turn (periodic jobs: they run again on their next tick)
 * Returns { skipped: true } when it did not run, else { result }.
 */
const HEAVY_LOCK = [7, 4242];
async function withHeavyWork(label, fn, { wait = true, maxWaitMs = 30 * 60 * 1000 } = {}) {
    const c = await pool.connect();
    let held = false;
    try {
        const t0 = Date.now();
        for (;;) {
            held = (await c.query('SELECT pg_try_advisory_lock($1, $2) AS got', HEAVY_LOCK)).rows[0].got;
            if (held) break;
            if (!wait || Date.now() - t0 > maxWaitMs) {
                logger.debug(`[heavy] ${label}: skipped, another heavy job is running`);
                return { skipped: true };
            }
            await new Promise((r) => setTimeout(r, 5000));
        }
        const waited = Date.now() - t0;
        if (waited > 1000) logger.info(`[heavy] ${label}: waited ${Math.round(waited / 1000)}s for another heavy job`);
        return { result: await fn() };
    } finally {
        if (held) await c.query('SELECT pg_advisory_unlock($1, $2)', HEAVY_LOCK).catch(() => {});
        c.release();
    }
}

async function prewarmHotTables() {
    return withHeavyWork('pre-warm', prewarmHotTablesNow);
}

async function prewarmHotTablesNow() {
    const RELS = [
        'idx_movie_streams_unenriched',        // tiny partial — stops enrich cold-thrash
        'idx_iptv_channel_names_name_trgm',    // distinct-name search (search-channel / Play)
        'iptv_channel_names',
        'epg_airing_now',                      // live "what is on now" lookups (~47k rows)
        'idx_epg_airing_now_channel',
        'iptv_channels_search_user_id_idx',
        'iptv_channels_search_source_id_idx',  // drives the JOIN iptv_sources
        'idx_iptv_channels_search_name_trgm',  // trgm GIN — interactive ILIKE search
        'iptv_channels_search_name_tsv_idx',   // tsv GIN — to_tsquery path
        'iptv_channels_search'                 // heap — the rows returned/sorted
    ];
    let client;
    try {
        client = await pool.connect();
        try {
            await client.query('CREATE EXTENSION IF NOT EXISTS pg_prewarm');
        } catch (e) {
            logger.warn(`[prewarm] pg_prewarm unavailable, skipping: ${e.message}`);
            return;
        }
        // Once per Postgres start, not per Node start: Postgres keeps its buffers when the
        // web server restarts (every backend save under nodemon), and re-reading these
        // ~1.5 GB took 71-498 s of disk each time (5 times on 2026-10-29, Postgres up since
        // Oct 23). The marker is the postmaster start time the last warm-up was done for.
        await client.query('CREATE TABLE IF NOT EXISTS app_runtime (k text PRIMARY KEY, v text)');
        const started = (await client.query('SELECT pg_postmaster_start_time()::text AS t')).rows[0].t;
        const last = (await client.query(`SELECT v FROM app_runtime WHERE k = 'prewarmed_for'`)).rows[0]?.v;
        if (last === started) {
            logger.info(`[prewarm] skipped: already warm for this Postgres start (${started})`);
            return;
        }
        await client.query('SET statement_timeout = 0'); // a full prewarm can exceed the 30s default
        const t0 = Date.now();
        const done = [];
        for (const rel of RELS) {
            try {
                const r = await client.query('SELECT pg_prewarm($1) AS pages', [rel]);
                done.push(`${rel}(${r.rows[0].pages})`);
            } catch (e) {
                logger.debug(`[prewarm] skip ${rel}: ${e.message}`);
            }
        }
        logger.info(`[prewarm] warmed ${done.length}/${RELS.length} relations in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
        await client.query(`INSERT INTO app_runtime (k, v) VALUES ('prewarmed_for', $1)
                            ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [started]);
    } catch (e) {
        logger.warn(`[prewarm] failed: ${e.message}`);
    } finally {
        if (client) client.release();
    }
}

// ============================================================================
// User Operations
// ============================================================================

async function createUser(username, email, passwordHash) {
    const query = `
        INSERT INTO users (username, email, password_hash)
        VALUES ($1, $2, $3)
        RETURNING id, username, email, created_at
    `;
    const result = await queryWithRetry(query, [username, email, passwordHash]);
    return result.rows[0];
}

async function getUserByEmail(email) {
    const query = 'SELECT * FROM users WHERE email = $1';
    const result = await queryWithRetry(query, [email]);
    return result.rows[0];
}

async function getUserByUsername(username) {
    const query = 'SELECT * FROM users WHERE username = $1';
    const result = await queryWithRetry(query, [username]);
    return result.rows[0];
}

async function getUserById(id) {
    const query = 'SELECT id, username, email, created_at, last_login FROM users WHERE id = $1';
    const result = await queryWithRetry(query, [id]);
    return result.rows[0];
}

async function updateLastLogin(userId) {
    const query = 'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1';
    await queryWithRetry(query, [userId]);
}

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
const SAVE_WAIT_REPORT_MS = parseInt(process.env.SAVE_WAIT_REPORT_MS, 10) || 10000;
/**
 * @param {Function} [onWait] called every SAVE_WAIT_REPORT_MS while queued with
 *   { waitedMs, ahead } (saves running or queued in front of this one). A bulk
 *   add queues every account behind the first; without this the UI heard
 *   nothing for the whole wait (339 s on 2026-11-02) and its stall detector fired.
 */
async function _acquireSaveSlot(onWait) {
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

function _releaseSaveSlot() {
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
    require('./channelSearchSync').notify();

    const elapsedSec = ((Date.now() - saveStartedAt) / 1000).toFixed(1);
    logger.info(
        `[saveChannels] Source ${sourceId}: ${savedCount} channels saved in ${elapsedSec}s via TRUNCATE+COPY`
    );
    onProgress({ saved: savedCount, total });
    return { saved: savedCount };
}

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

async function replaceChannelGroups(sourceId, groupTitles, channels) {
    if (!Array.isArray(groupTitles) || groupTitles.length === 0) return { saved: 0, removed: 0 };
    await _raiseSaveFlag();
    await _acquireSaveSlot();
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
        _releaseSaveSlot();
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

/**
 * Run one read with a real Postgres statement_timeout, so giving up also stops
 * the query. A Promise.race only stops waiting; Postgres keeps scanning.
 */
async function queryWithTimeout(query, params, ms) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL statement_timeout = ${parseInt(ms, 10)}`);
        const result = await client.query(query, params);
        await client.query('COMMIT');
        return result;
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
}

/**
 * The Channels page with "Source: All", no search and no category: one page of
 * all a user's channels by name. Sorting iptv_channels by name opens every
 * account's partition (378 on 2026-11-23, ~1,000 scattered reads for the first
 * page, past 30 s on a swapping laptop). iptv_channels_search holds the same
 * channels in one table with a (user_id, name) index, so a page is a single
 * index range. Accounts added in the last minute or two appear once the search
 * rows are rebuilt (channelSearchSync).
 */
const SEARCH_TIMEOUT_MS = parseInt(process.env.CHANNEL_SEARCH_TIMEOUT_MS, 10) || 15000;

async function getAllChannelsPageForUser(userId, { page, limit, search = '' }) {
    const offset = (page - 1) * limit;
    if (search) {
        // A search over every account: the search table's trigram index, not
        // one ILIKE per account partition (those never came back on
        // 2026-11-23). Bounded by a real statement timeout, because a search
        // the browser abandoned for the next keystroke otherwise kept running.
        const result = await queryWithTimeout(`
            SELECT cs.channel_id AS id, cs.name, cs.logo_url AS logo, cs.stream_url AS url,
                   cs.group_title, cs.group_title AS category, cs.tvg_id, cs.source_id AS "sourceId",
                   s.name AS "sourceName", s.type AS "sourceType", s.type AS source_type
            FROM (
                SELECT * FROM iptv_channels_search
                WHERE user_id = $1 AND name ILIKE $2
                LIMIT $3 OFFSET $4
            ) cs
            JOIN iptv_sources s ON s.id = cs.source_id`,
            [userId, `%${search.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`, limit, offset], SEARCH_TIMEOUT_MS);
        const total = offset + result.rows.length + (result.rows.length === limit ? limit : 0);
        return { channels: result.rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }
    const [rows, totals] = await Promise.all([
        queryWithRetry(`
            SELECT cs.channel_id AS id, cs.name, cs.logo_url AS logo, cs.stream_url AS url,
                   cs.group_title, cs.group_title AS category, cs.tvg_id, cs.source_id AS "sourceId",
                   s.name AS "sourceName", s.type AS "sourceType", s.type AS source_type
            FROM (
                SELECT * FROM iptv_channels_search
                WHERE user_id = $1 AND octet_length(name) <= 2000
                ORDER BY name
                LIMIT $2 OFFSET $3
            ) cs
            JOIN iptv_sources s ON s.id = cs.source_id
            ORDER BY cs.name`, [userId, limit, offset]),
        queryWithRetry('SELECT COALESCE(SUM(channel_count), 0)::bigint AS total FROM iptv_sources WHERE user_id = $1', [userId]),
    ]);
    const total = parseInt(totals.rows[0].total, 10) || 0;
    return { channels: rows.rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function getChannelsForSession(sessionId, options = {}) {
    // Extract options with defaults
    const page = parseInt(options.page) || 1;
    const limit = parseInt(options.limit) || 50;
    const search = options.search || '';
    // One or many. Multi-select on the Channels page sends every selected
    // category; a channel belongs to exactly one, so these are OR'd.
    const categoryList = (Array.isArray(options.categoryId)
        ? options.categoryId
        : (options.categoryId ? [options.categoryId] : [])
    ).map((c) => String(c)).filter(Boolean);
    const sourceId = options.sourceId ? parseInt(options.sourceId) : null;
    const userId = options.userId || null;

    if (userId && !sourceId && !categoryList.length) {
        return getAllChannelsPageForUser(userId, { page, limit, search });
    }

    // Use subquery for better query planning performance with large datasets
    // This forces PostgreSQL to use indexes instead of sequential scans
    let query = `
        SELECT c.channel_id as id, c.name, c.logo_url as logo, c.stream_url as url,
               c.group_title, c.category, c.tvg_id, c.source_id as "sourceId",
               s.name as "sourceName", s.type as "sourceType",
               c.source_type, c.source_username, c.source_password, c.source_url, c.source_mac
        FROM iptv_channels c
        JOIN iptv_sources s ON c.source_id = s.id
        WHERE c.source_id IN (SELECT id FROM iptv_sources WHERE session_id = $1 OR user_id = $2)
    `;

    const params = [sessionId, userId];
    let paramIndex = 3;

    // Filter by source_id if provided
    if (sourceId) {
        query += ` AND c.source_id = $${paramIndex}`;
        params.push(sourceId);
        paramIndex++;
    }

    // Filter by search term if provided
    if (search) {
        query += ` AND c.name ILIKE $${paramIndex}`;
        params.push(`%${search}%`);
        paramIndex++;
    }

    // Filter by category if provided
    if (categoryList.length) {
        // = ANY($n) rather than = $n: filtering must happen in SQL for every
        // selected category, not just one. Previously a multi-select sent no
        // category at all, so the server returned the first page of ALL
        // channels and the client filtered that page — if none of those rows
        // happened to be in the chosen categories the page showed "0 matches"
        // while each category plainly had data on its own.
        query += ` AND c.category = ANY($${paramIndex}::text[])`;
        params.push(categoryList);
        paramIndex++;
    }

    // Count total.
    //
    // For SEARCH queries we deliberately SKIP COUNT(*). `name ILIKE '%term%'`
    // is a leading-wildcard scan over ~874k rows with no usable index —
    // measured at 4s ("nhl") to 28s ("sport"). The 2s JS timeout below only
    // abandons the *Promise*; Postgres keeps running the query, so fast
    // typing stacks several multi-second scans that exhaust the connection
    // pool and make the whole app lag. The frontend derives "has more" from
    // the returned page length and never reads this total, so an estimate is
    // fine. The exact count is computed AFTER the data fetch (below) only
    // when not searching.
    let total = 0;
    let didCount = false;
    if (!search) {
        try {
            // Try exact count with a short timeout for small result sets
            const countQuery = query.replace(/SELECT c\.channel_id as id.*?\n.*?FROM/s, 'SELECT COUNT(*) as total FROM');
            const countResult = await queryWithTimeout(countQuery, params, 2000);
            total = countResult.rows && countResult.rows[0] ? parseInt(countResult.rows[0].total) : 0;
            didCount = true;
        } catch (err) {
            // If count times out, estimate based on limit
            // This is acceptable for pagination UX - users don't need exact totals
            logger.debug('Using estimated count for pagination');
            total = limit * 100; // Estimate: assume up to 100 pages worth of data
            didCount = true;
        }
    }

    // Get paginated results
    // Skip ORDER BY when searching for better performance with large datasets
    // Users care more about finding matching results quickly than alphabetical order
    if (!search) {
        query += ` ORDER BY c.name`;
    }
    query += ` LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
    const offset = (page - 1) * limit;
    params.push(limit, offset);

    // A search within one account or category: same real timeout as above.
    const result = search ? await queryWithTimeout(query, params, SEARCH_TIMEOUT_MS) : await queryWithRetry(query, params);

    // Search path: estimate the total from how full this page came back,
    // rather than running the expensive COUNT(*) scan. If the page is full
    // there's at least one more page; otherwise this is the last page.
    if (!didCount) {
        total = offset + result.rows.length + (result.rows.length === limit ? limit : 0);
    }

    return {
        channels: result.rows,
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit)
        }
    };
}

async function getChannelById(channelId) {
    const query = 'SELECT * FROM iptv_channels WHERE channel_id = $1';
    const result = await queryWithRetry(query, [channelId]);
    return result.rows[0];
}

// ============================================================================
// EPG Match Operations
// ============================================================================

async function saveEpgMatch(sessionId, userId, iptvChannelId, epgChannelId, useDummyEpg = false) {
    const query = `
        INSERT INTO epg_matches (session_id, user_id, iptv_channel_id, epg_channel_id, use_dummy_epg)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (session_id, iptv_channel_id)
        DO UPDATE SET
            epg_channel_id = EXCLUDED.epg_channel_id,
            use_dummy_epg = EXCLUDED.use_dummy_epg,
            updated_at = CURRENT_TIMESTAMP
        RETURNING *
    `;

    const result = await queryWithRetry(query, [sessionId, userId, iptvChannelId, epgChannelId, useDummyEpg]);
    return result.rows[0];
}

async function getMatchedChannels(sessionId, userId) {
    const query = `
        SELECT
            m.*,
            c.name as channel_name,
            c.logo_url,
            c.category,
            s.name as source_name,
            s.type as source_type
        FROM epg_matches m
        JOIN iptv_channels c ON m.iptv_channel_id = c.channel_id
        JOIN iptv_sources s ON c.source_id = s.id
        WHERE m.session_id = $1 OR m.user_id = $2
        ORDER BY m.created_at DESC
    `;

    const result = await queryWithRetry(query, [sessionId, userId]);
    return result.rows;
}

async function deleteEpgMatch(sessionId, iptvChannelId) {
    const query = 'DELETE FROM epg_matches WHERE session_id = $1 AND iptv_channel_id = $2';
    const result = await queryWithRetry(query, [sessionId, iptvChannelId]);
    return result.rowCount > 0;
}

// ============================================================================
// Credential Operations
// ============================================================================

async function saveCredential(credentialData) {
    const { user_id, session_id, username, password, expires_at } = credentialData;

    const query = `
        INSERT INTO credentials (user_id, session_id, username, password, expires_at)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (username)
        DO UPDATE SET
            password = EXCLUDED.password,
            expires_at = EXCLUDED.expires_at,
            updated_at = CURRENT_TIMESTAMP
        RETURNING *
    `;

    const result = await queryWithRetry(query, [user_id, session_id, username, password, expires_at]);
    return result.rows[0];
}

async function getCredentialByUsername(username) {
    const query = 'SELECT * FROM credentials WHERE username = $1 AND status = $2';
    const result = await queryWithRetry(query, [username, 'active']);
    return result.rows[0];
}

async function updateCredentialLastUsed(username) {
    const query = 'UPDATE credentials SET last_used = CURRENT_TIMESTAMP WHERE username = $1';
    await queryWithRetry(query, [username]);
}

// ============================================================================
// User EPG Sources
// ============================================================================

async function saveUserEpgSource(userId, sessionId, name, url) {
    const query = `
        INSERT INTO user_epg_sources (user_id, session_id, name, url)
        VALUES ($1, $2, $3, $4)
        RETURNING *
    `;

    const result = await queryWithRetry(query, [userId, sessionId, name, url]);
    return result.rows[0];
}

async function getUserEpgSources(userId, sessionId) {
    const query = `
        SELECT * FROM user_epg_sources
        WHERE (user_id = $1 OR session_id = $2) AND enabled = true
        ORDER BY created_at DESC
    `;

    const result = await queryWithRetry(query, [userId, sessionId]);
    return result.rows;
}

/**
 * Get alternate feeds for a channel across a user's active sources.
 * Used by FeedSelector to surface other providers that carry the
 * same channel so the user can pick a working stream when one fails.
 *
 * @param {number} userId        Owning user id (scopes the query).
 * @param {string} channelName   Channel name to match (case-insensitive).
 * @param {string} [tvgId]       Optional EPG channel id; widens the
 *                                match to include any source that
 *                                tags the channel with the same tvg_id.
 */
async function getAlternateFeeds(userId, channelName, tvgId = null) {
    if (!userId || !channelName) return [];

    const params = [userId, channelName];
    const tvgClause = tvgId
        ? (params.push(tvgId), 'OR c.tvg_id = $3')
        : '';

    const query = `
        SELECT
            c.id,
            c.channel_id,
            c.name,
            c.logo_url      AS logo,
            c.stream_url    AS url,
            c.group_title,
            c.tvg_id        AS epg_channel_id,
            s.id            AS source_id,
            s.name          AS source_name,
            s.type          AS source_type,
            p.priority,
            p.nickname      AS source_nickname,
            p.is_active
        FROM iptv_channels c
        JOIN iptv_sources s             ON c.source_id = s.id
        JOIN user_iptv_preferences p    ON s.id = p.source_id
        WHERE p.user_id = $1
          AND p.is_active = TRUE
          AND (LOWER(c.name) = LOWER($2) ${tvgClause})
        ORDER BY p.priority ASC, s.name ASC
    `;

    const result = await queryWithRetry(query, params);
    return result.rows.map((row) => ({
        id: row.id,
        channelId: row.channel_id,
        name: row.name,
        logo: row.logo,
        url: row.url,
        groupTitle: row.group_title,
        epgChannelId: row.epg_channel_id,
        source: {
            id: row.source_id,
            name: row.source_name,
            nickname: row.source_nickname || row.source_name,
            type: row.source_type,
            priority: row.priority,
            isActive: row.is_active === true
        }
    }));
}

// Export all functions
module.exports = {
    // Core
    pool,
    query: queryWithRetry,
    transaction,
    healthCheck,
    close,
    waitForReady,
    prewarmHotTables,
    withHeavyWork,
    SAVE_LOCK,
    SEARCH_ROWS_LOCK,
    CHANNEL_NAME_MAX_BYTES,
    addChannelNames,
    savesInFlight,
    markSourceSaveFailed,
    flagUnloadedSources,

    // Users
    createUser,
    getUserByEmail,
    getUserByUsername,
    getUserById,
    updateLastLogin,

    // Sources
    saveSource,
    getUserSources,
    deleteSource,
    lookupServerLocation,

    // Channels
    saveChannels,
    replaceChannelGroups,
    getChannelsForSession,
    queryWithTimeout,
    recountSourceCategories,
    getChannelById,
    getAlternateFeeds,
    ensureChannelsPartition,
    dropChannelsPartition,

    // EPG Matches
    saveEpgMatch,
    getMatchedChannels,
    deleteEpgMatch,

    // Credentials
    saveCredential,
    getCredentialByUsername,
    updateCredentialLastUsed,

    // User EPG Sources
    saveUserEpgSource,
    getUserEpgSources
};
