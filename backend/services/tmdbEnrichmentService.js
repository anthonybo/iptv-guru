const logger = require('../config/logger');
const postgresService = require('./postgresService');
const processEvents = require('./processEvents');
const featureFlags = require('./featureFlags');
const {
  normTitle,
  sameTitleKeys,
  linkSameTitle,
  markFailed,
  cleanProviderTitle,
  pickBestImdbHit,
  stripHtml,
  parseRuntimeSecs,
  parseYear,
} = require('./tmdb/titles');
const {
  searchImdbSuggest,
  fetchCinemeta,
  fetchTvmazeCast,
  fetchCinemetaSeriesEpisodes,
} = require('./tmdb/http');

/**
 * vodEnrichmentService (file kept as tmdbEnrichmentService.js for
 * backwards-compat imports) — background worker that backfills the
 * canonical `movies` / `series` tables with artwork, overview,
 * ratings, genres and cast looked up from no-API-key sources:
 *
 *   1. IMDb suggestion endpoint (the same JSON the IMDb search box
 *      uses) — gives an IMDb ID + poster + year. No key, no signup,
 *      handles 100% of titles we tested including 2026 streaming-only
 *      releases that iTunes/TMDB miss.
 *        https://v3.sg.media-imdb.com/suggestion/{first-char}/{slug}.json
 *
 *   2. Cinemeta (Stremio's free metadata service) — given the IMDb ID,
 *      returns plot, IMDb rating, genres, runtime, cast, plus a
 *      working poster from metahub.space CDN. No key, no signup.
 *        https://v3-cinemeta.strem.io/meta/{movie|series}/{imdb_id}.json
 *
 * Why this pairing: IMDb's suggestion endpoint nails the fuzzy
 * disambiguation (provider names → canonical title + IMDb ID); then
 * Cinemeta hands us everything else by ID without a second search
 * round-trip. Both endpoints have been stable for years and are used
 * by mainstream apps (IMDb's own search box, the Stremio addon
 * ecosystem). Either could change — the worker degrades gracefully:
 * a failed lookup logs and moves on to the next row.
 *
 * Pipeline per unenriched row:
 *   1. Normalise provider_name (strip [VIP], 4K/UHD/HDR cruft, year).
 *   2. Check in-memory + DB lookup cache. If we've enriched this
 *      title before, reuse the canonical row without an outbound call.
 *   3. IMDb suggest → best candidate (Levenshtein on title + year tie-break).
 *   4. Cinemeta fetch by IMDb ID → full metadata.
 *   5. Upsert into canonical `movies` / `series`. Cross-source dedup:
 *      UPDATE every other unenriched row whose normalised title
 *      shares a prefix so one lookup links the same title across
 *      every provider that carries it.
 *
 * Throttle: 500ms between requests. Both endpoints are community
 * services — be polite, not greedy. A 50k catalog will take many
 * hours; the worker re-ticks every 30s while there's work.
 *
 * No env var required. Auto-starts on backend boot. Set
 * VOD_ENRICHMENT_DISABLED=1 to opt out for deployments that don't
 * want outbound calls.
 */

const BATCH_PER_TICK = 50;
const TICK_INTERVAL_MS = 30 * 1000;
const IDLE_INTERVAL_MS = 5 * 60 * 1000;
const DISABLED = process.env.VOD_ENRICHMENT_DISABLED === '1';

let workerStarted = false;
let lastTickAt = 0;
const inMemoryMovieCache = new Map(); // (title_norm,year) → movie_id|null
const inMemorySeriesCache = new Map();

// ─── User-operation pause mechanism ───────────────────────────────
//
// The enrichment worker's "OR (movie_id IS NULL AND lower(regexp_
// replace(...)) LIKE $3)" UPDATE on movie_streams forces a seqscan
// and acquires row-level locks for the duration. A single tick can
// hold those locks for ~30 seconds. While that's running, user-
// initiated deletes (which cascade through movie_streams) stall
// waiting for the locks to release. The user sees a delete UI that
// "does nothing" for a minute.
//
// pause()/isPaused() let user-initiated work tell the worker to
// stand down. The worker checks isPaused() between rows in a tick
// and exits early; new ticks defer entirely. This prevents NEW
// UPDATEs from starting while a delete or refresh is in flight.
// We can't preempt the currently-running UPDATE — if one is in
// flight when the user clicks delete, that operation still has to
// finish — but blocking new ones means deletes don't queue up
// behind a steady stream of enrichment work.
//
// The worker may be in the jobs process, so a hold is also told to it, again every
// HOLD_REPEAT_MS. It ends HOLD_LASTS_MS after the last word: a main server that restarted
// mid-hold must not stop enrichment for good.
let pauseHoldCount = 0;
let heldUntil = 0;
let holdTimer = null;
const HOLD_REPEAT_MS = 15 * 1000;
const HOLD_LASTS_MS = 40 * 1000;

const tellHold = () => processEvents.emit('enrich-hold', { on: pauseHoldCount > 0 });
processEvents.on('enrich-hold', ({ on }) => { heldUntil = on ? Date.now() + HOLD_LASTS_MS : 0; });

function pause() {
  pauseHoldCount += 1;
  tellHold();
  holdTimer = holdTimer || setInterval(tellHold, HOLD_REPEAT_MS);
  let released = false;
  return function release() {
    if (released) return;
    released = true;
    pauseHoldCount -= 1;
    if (pauseHoldCount > 0) return;
    clearInterval(holdTimer);
    holdTimer = null;
    tellHold();
  };
}

function isPaused() {
  // pauseHoldCount = transient pause held by user-initiated ingest/deletes.
  // The feature flag is a runtime kill switch (e.g. while reindexing the
  // 1.5M-row movie_streams table) that survives across ticks.
  return pauseHoldCount > 0 || Date.now() < heldUntil || featureFlags.isEnabled('pause_vod_enrichment', false);
}

// ─── Movies ────────────────────────────────────────────────────────

// IMDb 'q' values for things we'll treat as "movies" in the UI's
// Movies tab. The IPTV provider has already decided this row is a
// stream of a single piece of content, so we include TV specials,
// TV movies, made-for-video, etc. — anything that isn't a series.
const MOVIE_TYPES = new Set([
  'feature', 'video', 'tvMovie', 'TV special', 'TV movie',
  'short', 'documentary'
]);
const SERIES_TYPES = new Set([
  'TV series', 'TV mini-series', 'TV miniseries', 'series'
]);

function extractTrailerYtId(meta) {
  const m = meta || {};
  const fromTrailers = Array.isArray(m.trailers) ? m.trailers.find((t) => t.source)?.source : null;
  const fromStreams = Array.isArray(m.trailerStreams) ? m.trailerStreams.find((t) => t.ytId)?.ytId : null;
  return fromTrailers || fromStreams || null;
}

function buildMovieRowFromCinemeta(suggestHit, meta) {
  // Cinemeta sometimes lacks fields; fall back to IMDb suggest data.
  const m = meta || {};
  return {
    tmdb_id: null,
    imdb_id: suggestHit.id,
    title: m.name || suggestHit.l || null,
    year: parseYear(m.year) || suggestHit.y || null,
    overview: stripHtml(m.description) || null,
    poster_url: m.poster || null,
    backdrop_url: m.background || null,
    runtime_secs: parseRuntimeSecs(m.runtime),
    genres: Array.isArray(m.genres) ? m.genres : [],
    director: Array.isArray(m.director) && m.director.length
      ? m.director[0]
      : (Array.isArray(m.writer) && m.writer.length ? m.writer[0] : null),
    cast_json: Array.isArray(m.cast) ? m.cast.slice(0, 12).map((name) => ({ name })) : [],
    rating_tmdb: m.imdbRating ? parseFloat(m.imdbRating) || null : null,
    released_on: m.released ? String(m.released).slice(0, 10) : null,
    trailer_youtube_id: extractTrailerYtId(m)
  };
}

/** The entry holding this title and year (title_norm as migration 028 generates it). */
async function titleYearOwner(table, row) {
  const r = await postgresService.query(
    `SELECT id, imdb_id FROM ${table} WHERE title_norm = lower(regexp_replace($1, '[^a-zA-Z0-9]+', '', 'g')) AND year = $2`,
    [row.title, row.year]);
  return r.rows[0] || null;
}

/**
 * An error that will happen again for this row: bad data, a key conflict, a bug. Only those
 * mark it tried; a timeout or lost connection (the laptop under load) leaves it for the next tick.
 */
const lastsForRow = (e) => /^2[23]/.test(String(e?.code || '')) || e instanceof TypeError || e instanceof RangeError;

async function upsertCanonicalMovie(row) {
  // Prefer conflict on imdb_id; fall back to (title_norm, year).
  if (row.imdb_id) {
    try {
      const r = await postgresService.query(
        `INSERT INTO movies
           (imdb_id, title, year, overview, poster_url, backdrop_url, runtime_secs,
            genres, director, cast_json, rating_tmdb, released_on, trailer_youtube_id, enriched_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
         ON CONFLICT (imdb_id) DO UPDATE SET
           title = EXCLUDED.title,
           year = EXCLUDED.year,
           overview = COALESCE(EXCLUDED.overview, movies.overview),
           poster_url = COALESCE(EXCLUDED.poster_url, movies.poster_url),
           backdrop_url = COALESCE(EXCLUDED.backdrop_url, movies.backdrop_url),
           runtime_secs = COALESCE(EXCLUDED.runtime_secs, movies.runtime_secs),
           genres = COALESCE(EXCLUDED.genres, movies.genres),
           director = COALESCE(EXCLUDED.director, movies.director),
           cast_json = COALESCE(EXCLUDED.cast_json, movies.cast_json),
           rating_tmdb = COALESCE(EXCLUDED.rating_tmdb, movies.rating_tmdb),
           released_on = COALESCE(EXCLUDED.released_on, movies.released_on),
           trailer_youtube_id = COALESCE(EXCLUDED.trailer_youtube_id, movies.trailer_youtube_id),
           enriched_at = NOW(), updated_at = NOW()
         RETURNING id`,
        [row.imdb_id, row.title, row.year, row.overview, row.poster_url,
         row.backdrop_url, row.runtime_secs, row.genres, row.director,
         JSON.stringify(row.cast_json), row.rating_tmdb, row.released_on,
         row.trailer_youtube_id]
      );
      return r.rows[0].id;
    } catch (e) {
      // A movie with this title and year is already known under another
      // IMDb id (or none): ON CONFLICT (imdb_id) can't cover the (title_norm, year) key, so the
      // insert failed and the same rows failed every tick (2,374 times on 2026-11-26). Link to it.
      if (e.code !== '23505' || !/title_norm_year/.test(e.constraint || e.message)) throw e;
      // Under another IMDb id it is a different title: linking would show its details, and the
      // upsert below would write this one's over them. Rethrown, so the row is marked tried.
      const owner = await titleYearOwner('movies', row);
      if (owner && owner.imdb_id && owner.imdb_id !== row.imdb_id) throw e;
      const id = await upsertCanonicalMovie({ ...row, imdb_id: null });
      await postgresService.query('UPDATE movies SET imdb_id = $1 WHERE id = $2 AND imdb_id IS NULL', [row.imdb_id, id]).catch(() => {});
      return id;
    }
  }
  const r = await postgresService.query(
    `INSERT INTO movies
       (title, year, overview, poster_url, backdrop_url, runtime_secs,
        genres, director, cast_json, rating_tmdb, released_on, trailer_youtube_id, enriched_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
     ON CONFLICT (title_norm, year) DO UPDATE SET
       overview = COALESCE(EXCLUDED.overview, movies.overview),
       poster_url = COALESCE(EXCLUDED.poster_url, movies.poster_url),
       backdrop_url = COALESCE(EXCLUDED.backdrop_url, movies.backdrop_url),
       runtime_secs = COALESCE(EXCLUDED.runtime_secs, movies.runtime_secs),
       genres = COALESCE(EXCLUDED.genres, movies.genres),
       director = COALESCE(EXCLUDED.director, movies.director),
       cast_json = COALESCE(EXCLUDED.cast_json, movies.cast_json),
       rating_tmdb = COALESCE(EXCLUDED.rating_tmdb, movies.rating_tmdb),
       trailer_youtube_id = COALESCE(EXCLUDED.trailer_youtube_id, movies.trailer_youtube_id),
       enriched_at = NOW(), updated_at = NOW()
     RETURNING id`,
    [row.title, row.year, row.overview, row.poster_url, row.backdrop_url,
     row.runtime_secs, row.genres, row.director, JSON.stringify(row.cast_json),
     row.rating_tmdb, row.released_on, row.trailer_youtube_id]
  );
  return r.rows[0].id;
}

async function enrichMovieRow(row) {
  const titleClean = cleanProviderTitle(row.provider_name);
  const titleYear = parseInt(String(row.provider_name).match(/\b(19|20)\d{2}\b/)?.[0] || '', 10);
  const year = Number.isFinite(titleYear) ? titleYear : null;

  const cacheKey = `${normTitle(titleClean)}|${year || ''}`;
  if (inMemoryMovieCache.has(cacheKey)) {
    const cachedId = inMemoryMovieCache.get(cacheKey);
    if (cachedId == null) { await markFailed('movie_streams', 'movie_id', row.id, sameTitleKeys(titleClean, year)); return false; }
    await postgresService.query(
      `UPDATE movie_streams SET movie_id = $1, updated_at = NOW() WHERE id = $2`,
      [cachedId, row.id]
    );
    return true;
  }

  const hits = await searchImdbSuggest(titleClean);
  const best = pickBestImdbHit(hits, titleClean, year, MOVIE_TYPES);
  if (!best) {
    inMemoryMovieCache.set(cacheKey, null);
    await markFailed('movie_streams', 'movie_id', row.id, sameTitleKeys(titleClean, year));
    return false;
  }
  const meta = await fetchCinemeta('movie', best.id);
  const movieRow = buildMovieRowFromCinemeta(best, meta);
  if (!movieRow.title) {
    inMemoryMovieCache.set(cacheKey, null);
    await markFailed('movie_streams', 'movie_id', row.id, sameTitleKeys(titleClean, year));
    return false;
  }
  const movieId = await upsertCanonicalMovie(movieRow);

  // Cross-source dedup, split into two statements so the planner
  // can use the right index for each branch:
  //
  //   1. PK lookup on the freshly-enriched row's id — fast, indexed.
  //   2. Prefix-LIKE on the partial functional index
  //      idx_movie_streams_provider_name_norm (migration 041) — was
  //      a 30s seqscan over 1.4M rows when combined with the OR
  //      above; now sub-ms via the indexed expression.
  //
  // The pre-041 single-statement form was holding row-level locks on
  // every scanned row for ~30s, stalling deletes/refreshes/imports.
  await postgresService.query(
    `UPDATE movie_streams SET movie_id = $1, updated_at = NOW() WHERE id = $2`,
    [movieId, row.id]
  );
  await linkSameTitle('movie_streams', 'movie_id', movieId, sameTitleKeys(titleClean, year));

  inMemoryMovieCache.set(cacheKey, movieId);
  return true;
}

// ─── Series ────────────────────────────────────────────────────────

function buildSeriesRowFromCinemeta(suggestHit, meta, tvmazeCast) {
  const m = meta || {};
  // Prefer TVMaze cast — it has character names + headshot URLs.
  // Fall back to Cinemeta's name-only list when TVMaze doesn't
  // carry the show.
  const cast = (Array.isArray(tvmazeCast) && tvmazeCast.length > 0)
    ? tvmazeCast
    : (Array.isArray(m.cast) ? m.cast.slice(0, 12).map((name) => ({ name })) : []);
  return {
    tmdb_id: null,
    imdb_id: suggestHit.id,
    title: m.name || suggestHit.l || null,
    year: parseYear(m.year) || suggestHit.y || null,
    overview: stripHtml(m.description) || null,
    poster_url: m.poster || null,
    backdrop_url: m.background || null,
    genres: Array.isArray(m.genres) ? m.genres : [],
    cast_json: cast,
    rating_tmdb: m.imdbRating ? parseFloat(m.imdbRating) || null : null,
    trailer_youtube_id: extractTrailerYtId(m)
  };
}

async function upsertCanonicalSeries(row) {
  if (row.imdb_id) {
    try {
      const r = await postgresService.query(
        `INSERT INTO series
           (imdb_id, title, year, overview, poster_url, backdrop_url,
            genres, cast_json, rating_tmdb, trailer_youtube_id, enriched_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
         ON CONFLICT (imdb_id) DO UPDATE SET
           title = EXCLUDED.title, year = EXCLUDED.year,
           overview = COALESCE(EXCLUDED.overview, series.overview),
           poster_url = COALESCE(EXCLUDED.poster_url, series.poster_url),
           backdrop_url = COALESCE(EXCLUDED.backdrop_url, series.backdrop_url),
           genres = COALESCE(EXCLUDED.genres, series.genres),
           cast_json = COALESCE(EXCLUDED.cast_json, series.cast_json),
           rating_tmdb = COALESCE(EXCLUDED.rating_tmdb, series.rating_tmdb),
           trailer_youtube_id = COALESCE(EXCLUDED.trailer_youtube_id, series.trailer_youtube_id),
           enriched_at = NOW(), updated_at = NOW()
         RETURNING id`,
        [row.imdb_id, row.title, row.year, row.overview, row.poster_url,
         row.backdrop_url, row.genres, JSON.stringify(row.cast_json), row.rating_tmdb,
         row.trailer_youtube_id]
      );
      return r.rows[0].id;
    } catch (e) {
      // A show with this title and year is already known under another
      // IMDb id (or none): ON CONFLICT (imdb_id) can't cover the (title_norm, year) key, so the
      // insert failed and the same rows failed every tick (2,374 times on 2026-11-26). Link to it.
      if (e.code !== '23505' || !/title_norm_year/.test(e.constraint || e.message)) throw e;
      // Under another IMDb id it is a different title: linking would show its details, and the
      // upsert below would write this one's over them. Rethrown, so the row is marked tried.
      const owner = await titleYearOwner('series', row);
      if (owner && owner.imdb_id && owner.imdb_id !== row.imdb_id) throw e;
      const id = await upsertCanonicalSeries({ ...row, imdb_id: null });
      await postgresService.query('UPDATE series SET imdb_id = $1 WHERE id = $2 AND imdb_id IS NULL', [row.imdb_id, id]).catch(() => {});
      return id;
    }
  }
  const r = await postgresService.query(
    `INSERT INTO series
       (title, year, overview, poster_url, backdrop_url,
        genres, cast_json, rating_tmdb, trailer_youtube_id, enriched_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
     ON CONFLICT (title_norm, year) DO UPDATE SET
       overview = COALESCE(EXCLUDED.overview, series.overview),
       poster_url = COALESCE(EXCLUDED.poster_url, series.poster_url),
       backdrop_url = COALESCE(EXCLUDED.backdrop_url, series.backdrop_url),
       genres = COALESCE(EXCLUDED.genres, series.genres),
       cast_json = COALESCE(EXCLUDED.cast_json, series.cast_json),
       rating_tmdb = COALESCE(EXCLUDED.rating_tmdb, series.rating_tmdb),
       trailer_youtube_id = COALESCE(EXCLUDED.trailer_youtube_id, series.trailer_youtube_id),
       enriched_at = NOW(), updated_at = NOW()
     RETURNING id`,
    [row.title, row.year, row.overview, row.poster_url, row.backdrop_url,
     row.genres, JSON.stringify(row.cast_json), row.rating_tmdb,
     row.trailer_youtube_id]
  );
  return r.rows[0].id;
}

async function enrichSeriesRow(row) {
  const titleClean = cleanProviderTitle(row.provider_name);
  const titleYearStr = (row.raw_meta?.releaseDate || '').slice(0, 4) ||
                       String(row.provider_name).match(/\b(19|20)\d{2}\b/)?.[0] || '';
  const year = titleYearStr ? parseInt(titleYearStr, 10) : null;

  const cacheKey = `${normTitle(titleClean)}|${year || ''}`;
  if (inMemorySeriesCache.has(cacheKey)) {
    const cachedId = inMemorySeriesCache.get(cacheKey);
    if (cachedId == null) { await markFailed('series_sources', 'series_id', row.id, sameTitleKeys(titleClean, year)); return false; }
    await postgresService.query(
      `UPDATE series_sources SET series_id = $1, updated_at = NOW() WHERE id = $2`,
      [cachedId, row.id]
    );
    return true;
  }

  const hits = await searchImdbSuggest(titleClean);
  const best = pickBestImdbHit(hits, titleClean, year, SERIES_TYPES);
  if (!best) {
    inMemorySeriesCache.set(cacheKey, null);
    await markFailed('series_sources', 'series_id', row.id, sameTitleKeys(titleClean, year));
    return false;
  }
  const meta = await fetchCinemeta('series', best.id);
  // TVMaze cast — adds character names + headshots Cinemeta lacks.
  // Best-effort; an empty array just means we fall back to Cinemeta's
  // name-only cast list inside buildSeriesRowFromCinemeta.
  const tvmazeCast = await fetchTvmazeCast(best.id);
  const seriesRow = buildSeriesRowFromCinemeta(best, meta, tvmazeCast);
  if (!seriesRow.title) {
    inMemorySeriesCache.set(cacheKey, null);
    await markFailed('series_sources', 'series_id', row.id, sameTitleKeys(titleClean, year));
    return false;
  }
  const seriesId = await upsertCanonicalSeries(seriesRow);

  // See enrichMovieRow for the rationale on splitting these.
  await postgresService.query(
    `UPDATE series_sources SET series_id = $1, updated_at = NOW() WHERE id = $2`,
    [seriesId, row.id]
  );
  await linkSameTitle('series_sources', 'series_id', seriesId, sameTitleKeys(titleClean, year));

  inMemorySeriesCache.set(cacheKey, seriesId);
  return true;
}

// ─── Worker tick ───────────────────────────────────────────────────

async function runTick() {
  if (DISABLED) return { skipped: true, reason: 'VOD_ENRICHMENT_DISABLED=1' };
  // Don't start a new tick while user-initiated work holds the
  // pause. The worker scheduler will retry on the next interval.
  if (isPaused()) return { skipped: true, reason: 'paused', attempted: 0, enriched: 0 };
  lastTickAt = Date.now();
  let enriched = 0;
  let attempted = 0;

  const movieRows = await postgresService.query(
    // Unmatched rows not yet tried, newest first, straight off idx_movie_streams_to_enrich.
    // (It sorted every unmatched row by updated_at each tick, and rows that failed stayed
    // at the head of the queue: only in-memory memory of failures, lost on restart.)
    `SELECT id, provider_name, raw_meta FROM movie_streams
     WHERE movie_id IS NULL AND enrich_failed_at IS NULL
     ORDER BY id DESC
     LIMIT $1`,
    [BATCH_PER_TICK]
  );
  for (const row of movieRows.rows) {
    // Re-check between rows so a long batch can be interrupted by
    // a user-initiated delete/refresh — without this, a 50-row tick
    // could take 5+ minutes during which the pause is honored only
    // on the next tick.
    if (isPaused()) {
      logger.info(`[enrich] tick paused mid-batch (movies); ${attempted} attempted, exiting early`);
      return { attempted, enriched, paused: true };
    }
    attempted++;
    try {
      const ok = await enrichMovieRow(row);
      if (ok) enriched++;
    } catch (e) {
      logger.warn(`[enrich] enrichMovieRow ${row.id} failed: ${e.message}`);
      // Marked tried, so the next tick moves on instead of picking the same rows again.
      if (lastsForRow(e)) await postgresService.query('UPDATE movie_streams SET enrich_failed_at = NOW() WHERE id = $1', [row.id]).catch(() => {});
    }
  }

  const seriesRows = await postgresService.query(
    `SELECT id, provider_name, raw_meta FROM series_sources
     WHERE series_id IS NULL AND enrich_failed_at IS NULL
     ORDER BY id DESC
     LIMIT $1`,
    [Math.floor(BATCH_PER_TICK / 2)]
  );
  for (const row of seriesRows.rows) {
    if (isPaused()) {
      logger.info(`[enrich] tick paused mid-batch (series); ${attempted} attempted, exiting early`);
      return { attempted, enriched, paused: true };
    }
    attempted++;
    try {
      const ok = await enrichSeriesRow(row);
      if (ok) enriched++;
    } catch (e) {
      logger.warn(`[enrich] enrichSeriesRow ${row.id} failed: ${e.message}`);
      // Marked tried, so the next tick moves on instead of picking the same rows again.
      if (lastsForRow(e)) await postgresService.query('UPDATE series_sources SET enrich_failed_at = NOW() WHERE id = $1', [row.id]).catch(() => {});
    }
  }

  if (attempted > 0) {
    logger.info(`[enrich] tick: ${enriched}/${attempted} rows enriched (IMDb + Cinemeta)`);
  }
  return { attempted, enriched };
}

function isConfigured() {
  return !DISABLED;
}

function start() {
  if (workerStarted) return;
  workerStarted = true;
  if (DISABLED) {
    logger.info('[enrich] VOD enrichment worker disabled via VOD_ENRICHMENT_DISABLED=1');
    return;
  }
  logger.info('[enrich] VOD enrichment worker starting (IMDb suggest + Cinemeta — no API key)');

  const tick = async () => {
    try {
      // Skips its turn while a heavy job (catalog rebuild, EPG parse...) runs.
      const r = await postgresService.withHeavyWork('enrichment', runTick, { wait: false });
      const result = r.skipped ? { attempted: 0, enriched: 0 } : r.result;
      const nextDelay = (result.attempted > 0 && result.enriched > 0)
        ? TICK_INTERVAL_MS
        : IDLE_INTERVAL_MS;
      setTimeout(tick, nextDelay);
    } catch (e) {
      logger.error(`[enrich] tick crashed: ${e.message}`);
      setTimeout(tick, IDLE_INTERVAL_MS);
    }
  };
  setTimeout(tick, 30 * 1000);
}

// Force-enrich a single row on demand (called by the API when a user
// opens a detail page for an unenriched item — no need to wait for
// the background batch to walk to it).
async function enrichMovieStreamId(movieStreamId) {
  const r = await postgresService.query(
    `SELECT id, provider_name, raw_meta, movie_id FROM movie_streams WHERE id = $1`,
    [movieStreamId]
  );
  const row = r.rows[0];
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.movie_id) return { ok: true, reason: 'already_enriched', movieId: row.movie_id };
  const linked = await enrichMovieRow(row);
  if (!linked) return { ok: false, reason: 'no_match' };
  const after = await postgresService.query(
    `SELECT movie_id FROM movie_streams WHERE id = $1`,
    [movieStreamId]
  );
  return { ok: true, reason: 'enriched', movieId: after.rows[0]?.movie_id };
}

async function enrichSeriesSourceId(seriesSourceId) {
  const r = await postgresService.query(
    `SELECT ss.id, ss.provider_name, ss.raw_meta, ss.series_id, s.imdb_id, s.cast_json
     FROM series_sources ss
     LEFT JOIN series s ON s.id = ss.series_id
     WHERE ss.id = $1`,
    [seriesSourceId]
  );
  const row = r.rows[0];
  if (!row) return { ok: false, reason: 'not_found' };
  // Already-enriched fast path: skip the IMDb+Cinemeta search but
  // still backfill TVMaze cast when the existing cast_json doesn't
  // carry character names / headshot images yet (old enrichments
  // predate the TVMaze pass).
  if (row.series_id) {
    const castHasImages = Array.isArray(row.cast_json) && row.cast_json.some((c) => c?.image);
    if (castHasImages || !row.imdb_id) {
      return { ok: true, reason: 'already_enriched', seriesId: row.series_id };
    }
    const tvmazeCast = await fetchTvmazeCast(row.imdb_id);
    if (tvmazeCast.length > 0) {
      await postgresService.query(
        `UPDATE series SET cast_json = $1, updated_at = NOW() WHERE id = $2`,
        [JSON.stringify(tvmazeCast), row.series_id]
      );
      return { ok: true, reason: 'cast_refreshed', seriesId: row.series_id };
    }
    return { ok: true, reason: 'already_enriched', seriesId: row.series_id };
  }
  const linked = await enrichSeriesRow(row);
  if (!linked) return { ok: false, reason: 'no_match' };
  const after = await postgresService.query(
    `SELECT series_id FROM series_sources WHERE id = $1`,
    [seriesSourceId]
  );
  return { ok: true, reason: 'enriched', seriesId: after.rows[0]?.series_id };
}

module.exports = {
  _test: { sameTitleKeys, linkSameTitle, markFailed, cleanProviderTitle, upsertCanonicalMovie, upsertCanonicalSeries, lastsForRow },
  start,
  runTick,
  isConfigured,
  cleanProviderTitle,
  normTitle,
  pickBestImdbHit,
  enrichMovieStreamId,
  enrichSeriesSourceId,
  fetchCinemetaSeriesEpisodes,
  // Pause/resume so user-initiated work can keep the enrichment
  // worker from acquiring new row locks on movie_streams while a
  // delete/refresh is in flight. Returns a release function.
  pause,
  isPaused
};
