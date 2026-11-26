// VOD movie/series detail (mounted by routes/vod.js).
const express = require('express');
const router = express.Router();
const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const { requireAuth } = require('../../middleware/authMiddleware');
const { normalizeGenres } = require('../../utils/genreNormalize');
const { withSourceHealth } = require('./shared');
const { accountState } = require('../../services/vodPlayable');

// Copies best first (2026-11-25): accounts whose stream test passed recently,
// fastest start first; then untested; accounts that failed last. play_state
// says which, so the page can lead with what will play.
const RANK = { works: 0, untested: 1, fails: 2 };
function bestFirst(rows) {
  return rows
    .map((r) => ({ ...r, play_state: accountState(r.test_at ? { passed: r.test_passed, tested_at: r.test_at } : null) }))
    .sort((a, b) => RANK[a.play_state] - RANK[b.play_state] || (a.test_ms ?? 1e9) - (b.test_ms ?? 1e9));
}

/**
 * GET /api/vod/movies/:id
 * id formats:
 *   "m:<movies.id>"     — canonical (enriched)
 *   "ms:<movie_streams.id>" — provider-only (not yet enriched)
 *
 * Returns the canonical metadata (if available) PLUS the full
 * list of per-source availability rows the user can play from.
 */
router.get('/movies/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const [prefix, rawId] = String(req.params.id).split(':');
    const idNum = parseInt(rawId, 10);
    if (!['m', 'ms'].includes(prefix) || !Number.isFinite(idNum)) {
      return res.status(400).json({ success: false, error: 'Invalid id' });
    }

    let movieId = prefix === 'm' ? idNum : null;
    if (prefix === 'ms') {
      // Map provider row → canonical (may still be null if unenriched).
      const r = await postgresService.query(
        `SELECT movie_id FROM movie_streams ms
         WHERE ms.id = $1 AND ms.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $2)`,
        [idNum, userId]
      );
      if (!r.rows.length) return res.status(404).json({ success: false, error: 'Not found' });
      movieId = r.rows[0].movie_id;
    }

    let canonical = null;
    if (movieId) {
      const cr = await postgresService.query(
        `SELECT id, tmdb_id, imdb_id, title, year, overview, poster_url, backdrop_url,
                runtime_secs, genres, director, cast_json, rating_tmdb, rating_imdb,
                released_on, trailer_youtube_id, enriched_at
         FROM movies WHERE id = $1`,
        [movieId]
      );
      canonical = cr.rows[0] || null;
    }

    // All per-source rows for this movie (or just the one provider row
    // when there's no canonical link). raw_meta is included so the
    // synthetic canonical can fall back to the provider's own poster.
    // source_username + source_type let the frontend disambiguate
    // multiple sources that share the same host (e.g., 6 different
    // lordstreams.live accounts). source_account_status surfaces dead
    // / expired accounts so the user can skip them without clicking.
    // vc.name = the provider's own category bucket for this stream
    // ("Action Movies", "[PT] Portuguese Movies", …). We surface it as a
    // fallback "classification" on the detail page for the long tail of
    // unenriched titles that have no canonical genre.
    const sourcesSql = movieId
      ? `SELECT ms.id AS movie_stream_id, ms.source_id,
                s.name AS source_name, s.nickname AS source_nickname,
                s.username AS source_username, s.type AS source_type,
                s.account_status AS source_account_status,
                s.exp_date AS source_exp_date,
                s.last_refresh_status AS source_refresh_status,
                s.failure_count AS source_failure_count,
                s.last_successful_refresh AS source_last_success,
                st.passed AS test_passed, st.tested_at AS test_at, st.median_ms AS test_ms,
                ms.provider_stream_id, ms.container_extension, ms.added_at, ms.provider_name, ms.rating,
                ms.raw_meta, vc.name AS provider_category
         FROM movie_streams ms JOIN iptv_sources s ON s.id = ms.source_id
         LEFT JOIN source_stream_tests st ON st.source_id = s.id
         LEFT JOIN vod_categories vc ON vc.source_id = ms.source_id AND vc.provider_category_id = ms.provider_category_id AND vc.kind = 'movie'
         WHERE ms.movie_id = $1 AND s.user_id = $2 ORDER BY ms.added_at DESC NULLS LAST`
      : `SELECT ms.id AS movie_stream_id, ms.source_id,
                s.name AS source_name, s.nickname AS source_nickname,
                s.username AS source_username, s.type AS source_type,
                s.account_status AS source_account_status,
                s.exp_date AS source_exp_date,
                s.last_refresh_status AS source_refresh_status,
                s.failure_count AS source_failure_count,
                s.last_successful_refresh AS source_last_success,
                st.passed AS test_passed, st.tested_at AS test_at, st.median_ms AS test_ms,
                ms.provider_stream_id, ms.container_extension, ms.added_at, ms.provider_name, ms.rating,
                ms.raw_meta, vc.name AS provider_category
         FROM movie_streams ms JOIN iptv_sources s ON s.id = ms.source_id
         LEFT JOIN source_stream_tests st ON st.source_id = s.id
         LEFT JOIN vod_categories vc ON vc.source_id = ms.source_id AND vc.provider_category_id = ms.provider_category_id AND vc.kind = 'movie'
         WHERE ms.id = $1 AND s.user_id = $2`;
    const sourcesResult = await postgresService.query(sourcesSql, [movieId || idNum, userId]);

    if (!canonical && sourcesResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Not found' });
    }

    // Synthetic canonical must cover every field VodDetail.jsx reads
    // (backdrop_url, runtime_secs, director, cast_json, genres,
    // rating_tmdb, …) or it crashes the moment any of those properties
    // are accessed. Poster falls back to the provider's stream_icon.
    const firstRaw = sourcesResult.rows[0]?.raw_meta || {};
    const synthetic = {
      id: null,
      tmdb_id: null,
      imdb_id: null,
      title: sourcesResult.rows[0]?.provider_name || null,
      year: null,
      overview: firstRaw.plot || firstRaw.description || null,
      poster_url: firstRaw.stream_icon || firstRaw.screenshot_uri || firstRaw.movie_image || firstRaw.cover_big || firstRaw.cover || firstRaw.pic || null,
      backdrop_url: firstRaw.backdrop_path?.[0] || null,
      runtime_secs: null,
      genres: normalizeGenres(firstRaw.genre ? String(firstRaw.genre).split(/[,/]/) : []),
      director: firstRaw.director || null,
      cast_json: null,
      // Provider rating arrives as a NUMERIC string ("0", "7.5"). Coerce
      // explicitly so a "0" doesn't surface as a meaningless ★0.0 chip.
      rating_tmdb: (parseFloat(sourcesResult.rows[0]?.rating) || null),
      rating_imdb: null,
      released_on: null,
      trailer_youtube_id: null,
      enriched_at: null
    };

    // Normalize canonical genres (collapse Sci-Fi/Science Fiction etc.)
    // so the detail chips match the filter labels.
    if (canonical) canonical.genres = normalizeGenres(canonical.genres);

    // Distinct provider category buckets across this movie's sources —
    // the frontend shows these as the classification when there are no
    // real genres (the unenriched long tail).
    const categories = [...new Set(
      sourcesResult.rows.map((r) => r.provider_category).filter(Boolean)
    )];

    res.json({
      success: true,
      movie: canonical || synthetic,
      categories,
      sources: bestFirst(withSourceHealth(sourcesResult.rows))
    });
  } catch (error) {
    logger.error(`[VOD movie] failed: ${error.message}`);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/vod/series/:id
 * P1 stub: returns the canonical series row + per-source availability.
 * Seasons + episodes will be populated by the lazy fetch in P2 (see
 * GET /api/vod/series/:id/episodes below — initially returns empty).
 */
router.get('/series/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const [prefix, rawId] = String(req.params.id).split(':');
    const idNum = parseInt(rawId, 10);
    if (!['s', 'ss'].includes(prefix) || !Number.isFinite(idNum)) {
      return res.status(400).json({ success: false, error: 'Invalid id' });
    }

    let seriesId = prefix === 's' ? idNum : null;
    if (prefix === 'ss') {
      const r = await postgresService.query(
        `SELECT series_id FROM series_sources ss
         WHERE ss.id = $1 AND ss.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $2)`,
        [idNum, userId]
      );
      if (!r.rows.length) return res.status(404).json({ success: false, error: 'Not found' });
      seriesId = r.rows[0].series_id;
    }

    let canonical = null;
    if (seriesId) {
      const cr = await postgresService.query(
        `SELECT id, tmdb_id, imdb_id, title, year, overview, poster_url, backdrop_url,
                genres, cast_json, rating_tmdb, trailer_youtube_id, enriched_at
         FROM series WHERE id = $1`,
        [seriesId]
      );
      canonical = cr.rows[0] || null;
    }

    // Same enriched per-source payload as /movies/:id (username + type
    // + account_status) so the SourceCard UI can disambiguate accounts.
    const sourcesSql = seriesId
      ? `SELECT ss.id AS series_source_id, ss.source_id,
                s.name AS source_name, s.nickname AS source_nickname,
                s.username AS source_username, s.type AS source_type,
                s.account_status AS source_account_status,
                s.exp_date AS source_exp_date,
                s.last_refresh_status AS source_refresh_status,
                s.failure_count AS source_failure_count,
                s.last_successful_refresh AS source_last_success,
                st.passed AS test_passed, st.tested_at AS test_at, st.median_ms AS test_ms,
                ss.provider_series_id, ss.last_episode_fetch, ss.provider_name, ss.raw_meta,
                ss.updated_at, vc.name AS provider_category
         FROM series_sources ss JOIN iptv_sources s ON s.id = ss.source_id
         LEFT JOIN source_stream_tests st ON st.source_id = s.id
         LEFT JOIN vod_categories vc ON vc.source_id = ss.source_id AND vc.provider_category_id = ss.provider_category_id AND vc.kind = 'series'
         WHERE ss.series_id = $1 AND s.user_id = $2 ORDER BY ss.updated_at DESC NULLS LAST`
      : `SELECT ss.id AS series_source_id, ss.source_id,
                s.name AS source_name, s.nickname AS source_nickname,
                s.username AS source_username, s.type AS source_type,
                s.account_status AS source_account_status,
                s.exp_date AS source_exp_date,
                s.last_refresh_status AS source_refresh_status,
                s.failure_count AS source_failure_count,
                s.last_successful_refresh AS source_last_success,
                st.passed AS test_passed, st.tested_at AS test_at, st.median_ms AS test_ms,
                ss.provider_series_id, ss.last_episode_fetch, ss.provider_name, ss.raw_meta,
                ss.updated_at, vc.name AS provider_category
         FROM series_sources ss JOIN iptv_sources s ON s.id = ss.source_id
         LEFT JOIN source_stream_tests st ON st.source_id = s.id
         LEFT JOIN vod_categories vc ON vc.source_id = ss.source_id AND vc.provider_category_id = ss.provider_category_id AND vc.kind = 'series'
         WHERE ss.id = $1 AND s.user_id = $2`;
    const sourcesResult = await postgresService.query(sourcesSql, [seriesId || idNum, userId]);

    if (!canonical && sourcesResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Not found' });
    }

    // Synthetic canonical must include every field VodDetail.jsx reads
    // (backdrop_url, genres, cast_json, rating_tmdb, …) — otherwise
    // the UI crashes on `row.backdrop_url` etc. Poster falls back to
    // the provider's cover art carried in raw_meta.
    const firstRaw = sourcesResult.rows[0]?.raw_meta || {};
    const synthetic = {
      id: null,
      tmdb_id: null,
      imdb_id: null,
      title: sourcesResult.rows[0]?.provider_name || null,
      year: null,
      overview: firstRaw.plot || firstRaw.description || null,
      poster_url: firstRaw.cover || firstRaw.cover_big || firstRaw.screenshot_uri || firstRaw.pic || firstRaw.stream_icon || null,
      backdrop_url: Array.isArray(firstRaw.backdrop_path) ? firstRaw.backdrop_path[0] : null,
      genres: normalizeGenres(firstRaw.genre ? String(firstRaw.genre).split(/[,/]/) : []),
      cast_json: null,
      rating_tmdb: null,
      trailer_youtube_id: null,
      enriched_at: null
    };

    if (canonical) canonical.genres = normalizeGenres(canonical.genres);
    const categories = [...new Set(
      sourcesResult.rows.map((r) => r.provider_category).filter(Boolean)
    )];

    res.json({
      success: true,
      series: canonical || synthetic,
      categories,
      sources: bestFirst(withSourceHealth(sourcesResult.rows))
    });
  } catch (error) {
    logger.error(`[VOD series] failed: ${error.message}`);
    res.status(500).json({ success: false, error: error.message });
  }
});


/**
 * GET /api/vod/slots?ids=50,252,314
 * Free connection slots on those accounts (services/vodSlots.js), so the detail
 * page can play from an account that isn't already full with other people.
 */
router.get('/slots', requireAuth, async (req, res) => {
  try {
    const ids = String(req.query.ids || '').split(',').map((x) => parseInt(x, 10)).filter(Number.isFinite);
    res.json({ success: true, slots: await require('../../services/vodSlots').slotsFor(req.user.id, ids) });
  } catch (e) {
    logger.warn(`[vod-slots] ${e.message}`);
    res.status(500).json({ success: false, error: e.message });
  }
});

module.exports = router;
