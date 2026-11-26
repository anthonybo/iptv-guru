// VOD force-enrich endpoints (mounted by routes/vod.js).
const express = require('express');
const router = express.Router();
const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const { requireAuth } = require('../../middleware/authMiddleware');
const enrichmentService = require('../../services/tmdbEnrichmentService');

/**
 * POST /api/vod/movies/:id/enrich
 * Force-enrich an unenriched movie row immediately. The UI calls this
 * when a user opens a detail page for a row whose canonical movie_id
 * is null — so they don't have to wait for the background worker to
 * walk to that row in its queue.
 *
 * Returns the enrichment result. The frontend should re-fetch the
 * detail after a successful response.
 */
router.post('/movies/:id/enrich', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const [prefix, rawId] = String(req.params.id).split(':');
    const idNum = parseInt(rawId, 10);
    if (!['m', 'ms'].includes(prefix) || !Number.isFinite(idNum)) {
      return res.status(400).json({ success: false, error: 'Invalid id' });
    }

    // Pick a representative movie_streams.id we own. For `m:<id>`
    // (already canonical), grab any one of the user's per-source rows
    // linked to it — we just need provider_name + raw_meta for the
    // enrichment lookup.
    let msId;
    if (prefix === 'ms') {
      const r = await postgresService.query(
        `SELECT ms.id FROM movie_streams ms
         WHERE ms.id = $1 AND ms.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $2)`,
        [idNum, userId]
      );
      msId = r.rows[0]?.id;
    } else {
      const r = await postgresService.query(
        `SELECT ms.id FROM movie_streams ms
         WHERE ms.movie_id = $1 AND ms.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $2)
         LIMIT 1`,
        [idNum, userId]
      );
      msId = r.rows[0]?.id;
    }
    if (!msId) return res.status(404).json({ success: false, error: 'Not found' });

    const result = await enrichmentService.enrichMovieStreamId(msId);
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error(`[VOD enrich movie] failed: ${error.message}`);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/series/:id/enrich', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const [prefix, rawId] = String(req.params.id).split(':');
    const idNum = parseInt(rawId, 10);
    if (!['s', 'ss'].includes(prefix) || !Number.isFinite(idNum)) {
      return res.status(400).json({ success: false, error: 'Invalid id' });
    }
    let ssId;
    if (prefix === 'ss') {
      const r = await postgresService.query(
        `SELECT ss.id FROM series_sources ss
         WHERE ss.id = $1 AND ss.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $2)`,
        [idNum, userId]
      );
      ssId = r.rows[0]?.id;
    } else {
      const r = await postgresService.query(
        `SELECT ss.id FROM series_sources ss
         WHERE ss.series_id = $1 AND ss.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $2)
         LIMIT 1`,
        [idNum, userId]
      );
      ssId = r.rows[0]?.id;
    }
    if (!ssId) return res.status(404).json({ success: false, error: 'Not found' });
    const result = await enrichmentService.enrichSeriesSourceId(ssId);
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error(`[VOD enrich series] failed: ${error.message}`);
    res.status(500).json({ success: false, error: error.message });
  }
});


module.exports = router;
