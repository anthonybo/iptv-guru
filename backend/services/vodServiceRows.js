/**
 * Rows per streaming service for Movies & TV (2026-11-25), as on the TV app
 * (iptv-guru-tv core/Vod.kt rowSpecs): providers file titles in categories
 * named after the service ("NETFLIX MOVIES", "EN - DISNEY+"), so a Netflix row
 * is every title in such a category on the user's working accounts.
 *
 * Kept in vod_service_titles (migration 081) and rebuilt in the background:
 * the live query took 108 s for Netflix on 2026-11-25. One user and kind at a
 * time, every 6 hours, and never while the user is doing provider work.
 */
const pg = require('./postgresService');
const logger = require('../utils/logger');
const foreground = require('./foregroundWork');
const processEvents = require('./processEvents');
const { workingSources } = require('./vodPlayable');
const { KINDS, dedupKeySql } = require('./vodCatalog/sql');

// Same services and patterns as the TV app, in the same order.
const SERVICES = [
    ['Netflix', 'netflix'], ['Disney+', 'disney'], ['Max', '\\yhbo\\y|\\ymax\\y'], ['Prime Video', 'amazon|\\yprime\\y'],
    ['Hulu', 'hulu'], ['Apple TV+', '\\yapple\\y'], ['Paramount+', 'paramount'], ['Peacock', 'peacock'], ['Starz', 'starz'],
    ['AMC+', '\\yamc\\y'], ['Discovery+', 'discovery'], ['Showtime', 'showtime'], ['Crunchyroll', 'crunchyroll'], ['BritBox', 'britbox'],
].map(([name, re]) => ({ name, re }));
// Topics found the same way (2026-11-26): providers keep "STAND-UP COMEDY" categories and add new
// specials to them, which is how the stand-up row stays current. Stored beside the services under
// their name; they are rows of their own (services/vodCollections.js), not streaming services.
// A topic reads every account's categories: they only say what a title is. Whether it plays is
// the catalog's own filter. (None of the 15 accounts with stand-up categories passed a stream
// test on 2026-11-26, while the specials sat on working accounts under "NETFLIX MOVIES".)
const TOPICS = [
    { name: 'Stand-up comedy', re: 'stand.?up|comedy special', kinds: ['movie'] },
];
// Dubbed or other-language categories, even when the titles are English (TV app: DUBBED).
const NOT_ENGLISH = 'dual audio|latino|acci[oó]n|terror|doblad|subtitulad|\\yesp\\y|\\yfr\\y|\\yde\\y|\\yar\\y|\\ytr\\y';
const EVERY_MS = 6 * 60 * 60 * 1000;
const QUERY_TIMEOUT_MS = 4 * 60 * 1000;

let timer = null;
let busy = false;
// When each user's rows were last rebuilt, so the home page's cached rows can tell they're stale.
const builtAt = new Map(); // `${userId}:${kind}` -> ms
processEvents.on('service-rows', ({ userId, kind }) => builtAt.set(`${userId}:${kind}`, Date.now()));

/** Rebuild one user's rows for one kind ('movie' | 'series'). */
async function rebuild(userId, kind) {
    const k = KINDS[kind];
    const working = await workingSources(userId);
    const all = (await pg.query('SELECT id FROM iptv_sources WHERE user_id = $1', [userId])).rows.map((r) => r.id);
    const sources = working || all;
    const topics = TOPICS.filter((t) => t.kinds.includes(kind)).map((t) => ({ ...t, topic: true }));
    const rows = [];
    for (const s of [...SERVICES, ...topics]) {
        if (foreground.yielding()) throw Object.assign(new Error('yielded to the user'), { yielded: true });
        const r = await pg.queryWithTimeout(
            `WITH cats AS (
                SELECT source_id, provider_category_id FROM vod_categories
                 WHERE kind = $1 AND source_id = ANY($2::int[]) AND name ~* $3 AND name !~* $4)
             SELECT ${dedupKeySql(k)} AS dedup_key, max(ms.${kind === 'movie' ? 'added_at' : 'updated_at'}) AS added_at
               FROM cats JOIN ${k.rawTable} ms ON ms.source_id = cats.source_id AND ms.provider_category_id = cats.provider_category_id
              GROUP BY 1`,
            [kind, s.topic ? all : sources, s.re, NOT_ENGLISH], QUERY_TIMEOUT_MS);
        for (const x of r.rows) rows.push([s.name, x.dedup_key, x.added_at]);
    }
    const client = await pg.pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('DELETE FROM vod_service_titles WHERE user_id = $1 AND kind = $2', [userId, kind]);
        for (let i = 0; i < rows.length; i += 1000) {
            const part = rows.slice(i, i + 1000);
            await client.query(
                `INSERT INTO vod_service_titles (user_id, kind, service, dedup_key, added_at)
                 SELECT $1, $2, u.service, u.key, u.added FROM unnest($3::text[], $4::text[], $5::timestamptz[]) AS u(service, key, added)
                 ON CONFLICT DO NOTHING`,
                [userId, kind, part.map((x) => x[0]), part.map((x) => x[1]), part.map((x) => x[2])]);
        }
        await client.query(`INSERT INTO vod_service_meta (user_id, kind, computed_at) VALUES ($1, $2, now())
                            ON CONFLICT (user_id, kind) DO UPDATE SET computed_at = now()`, [userId, kind]);
        await client.query('COMMIT');
        processEvents.emit('service-rows', { userId, kind });
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
    return rows.length;
}

const RETRY_MS = 30 * 60 * 1000;
/** Mark a failed rebuild as due again in RETRY_MS (computed_at only schedules rebuilds). */
async function backOff(userId, kind) {
    await pg.query(
        `INSERT INTO vod_service_meta (user_id, kind, computed_at) VALUES ($1, $2, now() - make_interval(secs => $3))
         ON CONFLICT (user_id, kind) DO UPDATE SET computed_at = EXCLUDED.computed_at`,
        [userId, kind, (EVERY_MS - RETRY_MS) / 1000]);
}

/** The user and kind whose rows are oldest (or missing), if any are due. */
async function nextDue() {
    const r = await pg.query(
        `SELECT u.user_id, k.kind FROM (SELECT DISTINCT user_id FROM iptv_sources) u
           CROSS JOIN (VALUES ('movie'), ('series')) k(kind)
           LEFT JOIN vod_service_meta m ON m.user_id = u.user_id AND m.kind = k.kind
          WHERE m.computed_at IS NULL OR m.computed_at < now() - make_interval(secs => $1)
          ORDER BY m.computed_at NULLS FIRST LIMIT 1`, [EVERY_MS / 1000]);
    return r.rows[0] || null;
}

async function tick() {
    if (busy || foreground.yielding()) return;
    busy = true;
    let due = null;
    try {
        due = await nextDue();
        if (!due) return;
        const t0 = Date.now();
        const n = await rebuild(due.user_id, due.kind);
        logger.info(`[vod-services] user ${due.user_id} ${due.kind}: ${n} titles in service rows (${Math.round((Date.now() - t0) / 1000)} s)`);
    } catch (e) {
        if (!e.yielded) {
            logger.warn(`[vod-services] ${e.message}; trying again in ${RETRY_MS / 60000} min`);
            // Without this, nextDue() hands back the same user and kind every 2 minutes, each
            // attempt running queries of up to 4 minutes (2026-11-26 review). Its rows stay as they were.
            if (due) await backOff(due.user_id, due.kind).catch(() => {});
        }
    } finally {
        busy = false;
    }
}

function start() {
    if (process.env.VOD_SERVICE_ROWS === '0' || timer) return;
    timer = setInterval(tick, 2 * 60 * 1000);
    setTimeout(tick, 30 * 1000);
}

module.exports = { SERVICES, TOPICS, rebuild, nextDue, tick, start, builtAt, backOff, RETRY_MS };
