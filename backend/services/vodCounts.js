/**
 * Movie and show counts for accounts whose catalogs are not stored (2026-11-25).
 *
 * The map's Movies / TV shows / 4K sizing read source_content_stats, which
 * contentStats.js fills from the stored catalog (movie_streams, series_sources).
 * Only 35 of 417 accounts had one stored, so 382 showed 0 movies. Storing the
 * rest would cost ~30 GB (690k stored titles take 3 GB), so this job only
 * COUNTS: it asks the provider for the lists, streams them through a parser
 * that counts each title and keeps nothing, then writes the four numbers.
 *
 * Light by design: one account a minute, movies then shows (never both at
 * once), never on an account that is failing, and it stops at once when the
 * user starts their own provider work (foregroundWork), like the stream tests.
 * A counted account is counted again after a week; a failed one after a day.
 */
const fetch = require('node-fetch');
const { JSONParser } = require('@streamparser/json');
const pg = require('./postgresService');
const logger = require('../utils/logger');
const foreground = require('./foregroundWork');

const UHD_RE = /\b(4k|uhd|2160p)\b/i;
const TICK_MS = Number(process.env.VOD_COUNTS_TICK_MS) || 60 * 1000;
const LIST_TIMEOUT_MS = 90 * 1000;
// The whole account, wall clock. node-fetch's timeout stops at the headers: a provider that
// sent them and then stalled mid-list held the counter (busy) until a restart (2026-11-26 review).
const ACCOUNT_MAX_MS = 4 * 60 * 1000;
// Same browser agent as the full download (xtreamVodService).
const HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
    Accept: 'application/json, */*',
};

let timer = null;
let busy = false;

const apiUrl = (s, action) => {
    const base = String(s.url).trim().replace(/\/+$/, '');
    const q = new URLSearchParams({ username: s.username, password: s.password, action });
    return `${base}/player_api.php?${q}`;
};

async function getJson(url, signal) {
    const res = await fetch(url, { headers: HEADERS, signal, timeout: LIST_TIMEOUT_MS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
}

/** Category ids whose name says 4K. Small list; a plain parse is fine. */
async function uhdCategories(s, action, signal) {
    try {
        const list = await (await getJson(apiUrl(s, action), signal)).json();
        return new Set((Array.isArray(list) ? list : []).filter((c) => UHD_RE.test(String(c?.category_name || ''))).map((c) => String(c.category_id)));
    } catch (e) {
        if (e.name === 'AbortError') throw e;
        return new Set(); // titles still count; 4K falls back to the title alone
    }
}

/**
 * Count the titles in one list response without holding it: the parser hands
 * over one title at a time and each is dropped after it is looked at.
 */
async function countList(s, action, idKey, uhdCats, signal) {
    const res = await getJson(apiUrl(s, action), signal);
    const parser = new JSONParser({ paths: ['$.*'], keepStack: false });
    let n = 0;
    let uhd = 0;
    let notList = false;
    parser.onValue = ({ value }) => {
        if (!value || typeof value !== 'object' || value[idKey] == null) return;
        n += 1;
        if (UHD_RE.test(String(value.name || '')) || uhdCats.has(String(value.category_id))) uhd += 1;
    };
    let first = true;
    for await (const chunk of res.body) {
        if (first) {
            first = false;
            // Some panels answer an object ({"user_info":…}) or an HTML page instead of a list.
            if (!/^\s*\[/.test(chunk.toString('utf8', 0, 64))) { notList = true; break; }
        }
        parser.write(chunk);
    }
    if (notList) throw new Error(`${action} did not return a list`);
    return { n, uhd };
}

/** Count one account's movies and shows and store them. */
async function countFor(s, signal) {
    const movieCats = await uhdCategories(s, 'get_vod_categories', signal);
    const m = await countList(s, 'get_vod_streams', 'stream_id', movieCats, signal);
    const seriesCats = await uhdCategories(s, 'get_series_categories', signal);
    const t = await countList(s, 'get_series', 'series_id', seriesCats, signal);
    await pg.query(
        // computed_at is contentStats.js's (channels): 'epoch' on a new row leaves its channels to be counted next.
        `INSERT INTO source_content_stats (source_id, movies, series, uhd_movies, uhd_series, vod_counted_at, vod_count_error, computed_at)
         VALUES ($1, $2, $3, $4, $5, now(), NULL, 'epoch')
         ON CONFLICT (source_id) DO UPDATE SET movies = EXCLUDED.movies, series = EXCLUDED.series,
            uhd_movies = EXCLUDED.uhd_movies, uhd_series = EXCLUDED.uhd_series, vod_counted_at = now(), vod_count_error = NULL`,
        [s.id, m.n, t.n, m.uhd, t.uhd]
    );
    return { movies: m.n, series: t.n, uhdMovies: m.uhd, uhdSeries: t.uhd };
}

/**
 * Next account to count: a working Xtream account without both movies and shows
 * stored (those are counted from their rows), never counted, counted over a week ago, or
 * failed over a day ago.
 *
 * Spread across servers first (2026-11-25): the account comes from the server
 * with the fewest accounts already known, so every server gets one count before
 * any gets a second (one counted account is enough for its map tile). Within
 * that, longest-waiting first.
 */
const HOST = String.raw`lower(regexp_replace(s.url, '^[a-z]+://([^/:]+).*$', '\1', 'i'))`;
async function nextAccount({ userId = null } = {}) {
    const r = await pg.query(
        `WITH known AS (
            SELECT s.user_id, ${HOST} AS host, count(*) AS n
              FROM iptv_sources s JOIN source_content_stats c ON c.source_id = s.id
             WHERE (c.movies > 0 AND c.series > 0) OR (c.vod_counted_at IS NOT NULL AND c.vod_count_error IS NULL)
             GROUP BY 1, 2
         )
         SELECT s.id, s.url, s.username, s.password
           FROM iptv_sources s
           LEFT JOIN source_content_stats c ON c.source_id = s.id
           LEFT JOIN known k ON k.user_id = s.user_id AND k.host = ${HOST}
          WHERE s.type = 'xtream' AND s.username IS NOT NULL AND s.password IS NOT NULL
            AND s.last_refresh_status = 'success'
            AND ($1::int IS NULL OR s.user_id = $1)
            -- Unless both kinds are stored (some have shows but no movies, after a failed movie download)
            AND NOT (EXISTS (SELECT 1 FROM movie_streams m WHERE m.source_id = s.id)
                     AND EXISTS (SELECT 1 FROM series_sources x WHERE x.source_id = s.id))
            AND (c.vod_counted_at IS NULL
                 OR c.vod_counted_at < now() - CASE WHEN c.vod_count_error IS NULL THEN interval '7 days' ELSE interval '1 day' END)
          ORDER BY COALESCE(k.n, 0), c.vod_counted_at ASC NULLS FIRST, s.id
          LIMIT 1`, [userId]
    );
    return r.rows[0] || null;
}

async function tick() {
    if (busy || foreground.yielding()) return;
    busy = true;
    let s = null;
    try {
        s = await nextAccount();
        if (!s) return;
        const limit = new AbortController();
        const timer = setTimeout(() => limit.abort(), ACCOUNT_MAX_MS);
        let got;
        try {
            got = await countFor(s, AbortSignal.any([foreground.backgroundSignal(), limit.signal]));
        } catch (e) {
            if (e.name === 'AbortError' && limit.signal.aborted) throw new Error(`gave up after ${ACCOUNT_MAX_MS / 60000} minutes`);
            throw e;
        } finally {
            clearTimeout(timer);
        }
        logger.info(`[vod-counts] source ${s.id}: ${got.movies} movies, ${got.series} shows (${got.uhdMovies}/${got.uhdSeries} 4K)`);
    } catch (e) {
        if (e.name === 'AbortError') return; // the user started something; this account is first next time
        if (s) {
            logger.warn(`[vod-counts] source ${s.id}: ${e.message}; trying again tomorrow`);
            await pg.query(
                `INSERT INTO source_content_stats (source_id, vod_counted_at, vod_count_error, computed_at) VALUES ($1, now(), $2, 'epoch')
                 ON CONFLICT (source_id) DO UPDATE SET vod_counted_at = now(), vod_count_error = EXCLUDED.vod_count_error`,
                [s.id, String(e.message).slice(0, 300)]
            ).catch(() => {});
        } else {
            logger.warn(`[vod-counts] ${e.message}`);
        }
    } finally {
        busy = false;
    }
}

function start() {
    if (process.env.VOD_COUNTS === '0' || timer) return;
    timer = setInterval(tick, TICK_MS);
}

module.exports = { countFor, countList, nextAccount, tick, start, UHD_RE, ACCOUNT_MAX_MS };
