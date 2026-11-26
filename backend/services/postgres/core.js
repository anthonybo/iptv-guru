/**
 * PostgreSQL Database Service
 * Replaces iptvDatabaseService.js for production scalability
 *
 * Core: the connection pool, query helpers, the startup readiness gate, the
 * heavy-work lock and the cache prewarm. Everything else in services/postgres
 * builds on these.
 */

const { Pool } = require('pg');
const logger = require('../../utils/logger');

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

module.exports = {
    pool,
    queryWithRetry,
    transaction,
    healthCheck,
    close,
    waitForReady,
    prewarmHotTables,
    withHeavyWork,
    queryWithTimeout,
};
