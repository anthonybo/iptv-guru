const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware/authMiddleware');

router.use(authMiddleware);

/**
 * VOD browse + detail routes.
 *
 *   GET  /api/vod/categories?kind=movie|series   — flat per-source list
 *   GET  /api/vod/movies?category=&search=&page= — paginated browse
 *   GET  /api/vod/series?category=&search=&page= — paginated browse
 *   GET  /api/vod/movies/:id                     — single canonical movie + available sources
 *   GET  /api/vod/series/:id                     — single canonical series + seasons (P2 lazy)
 *
 * "id" semantics here are deliberately the CANONICAL movies.id /
 * series.id when one exists. When the row hasn't been enriched yet
 * (most rows initially), the id is the movie_streams.id /
 * series_sources.id with a `provider:` prefix so the URL space
 * stays one-tier from the caller's perspective.
 *
 * Cross-source dedup happens in the queries themselves: rows
 * grouped by movie_id (or by `provider_name + COALESCE(...year...)`
 * when movie_id is NULL) are surfaced once with an aggregated
 * "sources" array describing every account that carries them.
 */

// Handlers live in routes/vod/. Mount order is the original route order
// (lists before the /:id detail routes).
router.use(require('./vod/browseMovies'));  // /catalog/status, /catalog/:kind/cancel, /genres, /categories, /movies
router.use(require('./vod/browseSeries'));  // /series
router.use(require('./vod/home'));          // /home, /progress, /list (Movies & TV home, 2026-11-25)
router.use(require('./vod/detail'));        // /movies/:id, /series/:id
router.use(require('./vod/episodes'));      // /series/:id/episodes
router.use(require('./vod/enrich'));        // POST /movies/:id/enrich, /series/:id/enrich

module.exports = router;
