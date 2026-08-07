/**
 * EPG Refresh Routes - handles refreshing individual or all EPG sources
 */
const express = require('express');
const router = express.Router();
const logger = require('../config/logger');
const { authMiddleware } = require('../middleware/authMiddleware');

// All routes require authentication
router.use(authMiddleware);

/**
 * POST /api/epg-refresh/source
 * Refresh a single EPG source
 */
router.post('/source', async (req, res) => {
  try {
    const { url } = req.body;
    const userId = req.user?.id;

    if (!url) {
      return res.status(400).json({ error: 'EPG source URL is required' });
    }

    logger.info(`[EPG REFRESH] User ${userId} requesting refresh of single source: ${url}`);

    // Resolve the display name for this source.
    //
    // saveSource upserts with `name = EXCLUDED.name`, so whatever we pass here
    // overwrites the stored name. The old lookup only consulted
    // user_epg_sources, so refreshing a *system* source (one from
    // config/epg_sources.json) fell through to the filename fallback and
    // renamed it in the DB — "Open EPG - Sports" became "sports1.xml".
    // configService.getEpgSources() is the single source of truth for both
    // system and user sources, so match against that first.
    // Fallback: last non-empty path segment, else the hostname. A plain
    // `split('/').pop()` yields '' for any URL ending in a slash, which then
    // shows up in logs and errors as "Downloaded file for  is not XMLTV".
    let sourceName = url
      .split('?')[0]
      .split('/')
      .filter(Boolean)
      .pop() || url;
    try {
      const configService = require('../services/configService');
      const known = await configService.getEpgSources();
      const match = (known || []).find((s) => s && s.url === url);
      if (match && match.name) {
        sourceName = match.name;
      }
    } catch (err) {
      logger.debug(`Could not look up configured source name: ${err.message}`);
    }

    // Parse straight into Postgres via the streaming parser.
    //
    // This used to call epgService.loadSingleEpgSource, which buffers the
    // entire feed — every channel and every programme — in the heap before
    // any of it reaches the database, then this handler flattened the whole
    // programMap into yet another array of fresh objects. On a large source
    // (epg_ripper_ALL_SOURCES1: 26,675 channels / 2.68M programmes) that was
    // ~4GB of retained heap for one HTTP request.
    //
    // parseEpgSource registers the source, downloads, clears the old rows and
    // streams channels + programmes to Postgres in batches, returning only
    // counts. Peak memory is bounded by the batch size, not the feed size.
    const epgParserService = require('../services/epgParserService');
    const result = await epgParserService.parseEpgSource(
      { name: sourceName, url },
      { force: true }
    );

    const channelCount = result.channelCount || 0;
    const programCount = result.programCount || 0;

    if (!result.success || (channelCount === 0 && programCount === 0)) {
      logger.warn(`[EPG REFRESH] EPG source loaded but returned no data: ${url}`);
      return res.status(400).json({
        success: false,
        error: result.error
          || 'EPG source loaded but contained no channels or programs. The URL may be invalid or the file may be empty.'
      });
    }

    logger.info(`[EPG REFRESH] Saved EPG from ${url}: ${channelCount} channels, ${programCount} programs`);

    // Mark user EPG source as verified if it successfully loaded data
    if (channelCount > 0 && userId) {
      try {
        const iptvDatabaseService = require('../services/iptvDatabase');
        const iptvDb = await iptvDatabaseService.connect();
        await new Promise((resolve, reject) => {
          iptvDb.run(
            'UPDATE user_epg_sources SET verified = 1 WHERE url = ? AND user_id = ?',
            [url, userId],
            (err) => {
              if (err) reject(err);
              else resolve();
            }
          );
        });
        logger.info(`[EPG REFRESH] Marked user EPG source as verified: ${url}`);
      } catch (verifyErr) {
        logger.warn(`[EPG REFRESH] Could not mark source as verified: ${verifyErr.message}`);
      }
    }

    return res.json({
      success: true,
      message: `Successfully loaded and saved ${channelCount} channels and ${programCount} programs`,
      channelCount,
      programCount
    });
  } catch (error) {
    logger.error(`[EPG REFRESH] Error refreshing EPG source: ${error.message}`);
    return res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

module.exports = router;
