/**
 * What each account carries (2026-11-25), for the My IPTV Sources map: total
 * channels, HD and 4K channels, movies, shows and 4K titles. Kept in
 * source_content_stats (migration 079).
 *
 * Counted one account at a time from that account's own rows (its channel
 * partition is ~0.5 s for 52k channels; counting all 6.3M channels at once
 * timed out). A background tick refreshes the account whose stats are
 * missing or older than its last successful refresh, then a week-old one.
 * Database only, but it still yields to the user's own work (foregroundWork).
 * Accounts without a stored catalog get movie and show counts from vodCounts.js.
 */
const pg = require('./postgresService');
const logger = require('../utils/logger');
const foreground = require('./foregroundWork');

const HD = String.raw`\y(hd|fhd|1080p?)\y`;
const UHD = String.raw`\y(4k|uhd|2160p)\y`;
const TICK_MS = Number(process.env.CONTENT_STATS_TICK_MS) || 5 * 1000;
// A background count may take a while on an account with a huge VOD list (one
// hit the default statement timeout on 2026-11-25); it never blocks the user.
const COUNT_TIMEOUT_MS = 2 * 60 * 1000;

let timer = null;
let busy = false;

async function computeFor(sourceId) {
    const id = parseInt(sourceId, 10);
    const ch = (await pg.queryWithTimeout(
        `SELECT count(*)::int AS channels,
                count(*) FILTER (WHERE name ~* $2)::int AS hd,
                count(*) FILTER (WHERE name ~* $3 OR group_title ~* $3)::int AS uhd
           FROM iptv_channels WHERE source_id = $1`, [id, HD, UHD], COUNT_TIMEOUT_MS)).rows[0];
    // VOD: 4K by title, or by the provider category it sits in.
    const vod = async (table, kind) => (await pg.queryWithTimeout(
        `SELECT count(*)::int AS n,
                count(*) FILTER (WHERE v.provider_name ~* $2 OR c.name ~* $2)::int AS uhd
           FROM ${table} v
           LEFT JOIN vod_categories c ON c.source_id = v.source_id AND c.kind = $3 AND c.provider_category_id = v.provider_category_id
          WHERE v.source_id = $1`, [id, UHD, kind], COUNT_TIMEOUT_MS)).rows[0];
    const m = await vod('movie_streams', 'movie');
    const s = await vod('series_sources', 'series');
    await pg.query(
        `INSERT INTO source_content_stats (source_id, channels, hd_channels, uhd_channels, movies, series, uhd_movies, uhd_series, computed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
         ON CONFLICT (source_id) DO UPDATE SET channels = EXCLUDED.channels, hd_channels = EXCLUDED.hd_channels,
            uhd_channels = EXCLUDED.uhd_channels, computed_at = now(),
            -- Per kind: none stored but vodCounts.js counted them from the provider -> keep that count, not a 0.
            -- (Some accounts have their shows stored but not their movies, e.g. after a failed movie download.)
            movies     = CASE WHEN $9  AND source_content_stats.vod_counted_at IS NOT NULL THEN source_content_stats.movies     ELSE EXCLUDED.movies END,
            uhd_movies = CASE WHEN $9  AND source_content_stats.vod_counted_at IS NOT NULL THEN source_content_stats.uhd_movies ELSE EXCLUDED.uhd_movies END,
            series     = CASE WHEN $10 AND source_content_stats.vod_counted_at IS NOT NULL THEN source_content_stats.series     ELSE EXCLUDED.series END,
            uhd_series = CASE WHEN $10 AND source_content_stats.vod_counted_at IS NOT NULL THEN source_content_stats.uhd_series ELSE EXCLUDED.uhd_series END`,
        [id, ch.channels, ch.hd, ch.uhd, m.n, s.n, m.uhd, s.uhd, m.n === 0, s.n === 0]
    );
}

/** The account most in need of counting: never counted, refreshed since, or a week old. */
async function nextSource() {
    const r = await pg.query(
        `SELECT s.id FROM iptv_sources s
           LEFT JOIN source_content_stats c ON c.source_id = s.id
          WHERE c.source_id IS NULL
             OR (s.last_successful_refresh IS NOT NULL AND s.last_successful_refresh > c.computed_at)
             OR c.computed_at < now() - interval '7 days'
          ORDER BY c.computed_at ASC NULLS FIRST, s.id
          LIMIT 1`
    );
    return r.rows[0]?.id ?? null;
}

async function tick() {
    if (busy || foreground.yielding()) return;
    busy = true;
    try {
        const id = await nextSource();
        if (id != null) {
            try {
                await computeFor(id);
            } catch (e) {
                // Mark it tried so the next tick moves on; it is counted again after
                // its next refresh, or in a week. (Retrying at once looped on it.)
                logger.warn(`[content-stats] source ${id}: ${e.message}; trying again after its next refresh`);
                await pg.query(
                    `INSERT INTO source_content_stats (source_id, computed_at) VALUES ($1, now())
                     ON CONFLICT (source_id) DO UPDATE SET computed_at = now()`, [id]);
            }
        }
    } catch (e) {
        logger.warn(`[content-stats] ${e.message}`);
    } finally {
        busy = false;
    }
}

function start() {
    if (process.env.CONTENT_STATS === '0' || timer) return;
    timer = setInterval(tick, TICK_MS);
}

/** Every account of the user's, with its counts (zeros until counted). */
async function forUser(userId) {
    const r = await pg.query(
        `SELECT s.id, s.type, s.last_refresh_status, c.channels, c.hd_channels, c.uhd_channels, c.movies, c.series, c.uhd_movies, c.uhd_series, c.computed_at,
                -- Each kind is known when some of it is stored, or vodCounts.js counted it (a 0 then is real).
                (c.movies > 0 OR (c.vod_counted_at IS NOT NULL AND c.vod_count_error IS NULL)) AS movies_known,
                (c.series > 0 OR (c.vod_counted_at IS NOT NULL AND c.vod_count_error IS NULL)) AS series_known,
                c.vod_count_error
           FROM iptv_sources s LEFT JOIN source_content_stats c ON c.source_id = s.id
          WHERE s.user_id = $1`, [userId]);
    return r.rows;
}

module.exports = { computeFor, nextSource, tick, start, forUser, HD, UHD };
