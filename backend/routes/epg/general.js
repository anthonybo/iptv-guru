/** Session start, channel search, counts, and the background guide sync. */
const express = require('express');
const router = express.Router();
const logger = require('../../utils/logger');
const sessionStorage = require('../../utils/session');
const epgQueryService = require('../../services/epgQueryService');

/**
 * POST /init
 * Initialize EPG session
 */
router.post('/init', async (req, res) => {
  try {
    const { sessionId } = req.body;

    if (!sessionId) {
      return res.status(400).json({ error: 'Session ID is required' });
    }

    logger.info(`Initializing EPG session ${sessionId}`);

    // Check for existing session
    let session = await sessionStorage.getSession(sessionId);

    if (!session) {
      logger.info(`Creating new EPG session ${sessionId}`);
      session = await sessionStorage.createSession(sessionId, {
        data: {
          channels: []
        }
      });
    } else if (!session.data || !session.data.channels) {
      logger.info(`Updating EPG session ${sessionId} with channels array`);
      session = await sessionStorage.updateSession(sessionId, {
        data: {
          channels: []
        }
      });
    }

    // Get database stats
    const stats = await epgQueryService.getDatabaseStats();

    return res.json({
      success: true,
      sessionId,
      message: `EPG session initialized with ID ${sessionId}`,
      stats,
      dbType: 'postgresql'
    });
  } catch (error) {
    logger.error(`Error initializing EPG session: ${error.message}`);
    return res.status(500).json({
      error: `Failed to initialize EPG session: ${error.message}`
    });
  }
});

/**
 * GET /search
 * Global search endpoint without session
 */
router.get('/search', async (req, res) => {
  try {
    const { query } = req.query;

    logger.info(`Global search requested for term: ${query}`);

    if (!query || query.length < 2) {
      return res.status(400).json({ error: 'Search query must be at least 2 characters' });
    }

    const results = await epgQueryService.searchChannels(query);
    const stats = await epgQueryService.getDatabaseStats();

    return res.json({
      results,
      term: query,
      sessionId: `db_${Date.now()}`,
      sourceCount: stats.sourceCount,
      channelCount: stats.channelCount,
      matches: results.length,
      message: results.length > 0
        ? `Found ${results.length} matches for "${query}"`
        : `No matches found for "${query}"`
    });
  } catch (error) {
    logger.error(`Error in global search: ${error.message}`);
    res.status(500).json({ error: `Search error: ${error.message}` });
  }
});

/**
 * GET /debug/stats
 * Get database statistics
 */
router.get('/debug/stats', async (req, res) => {
  try {
    const stats = await epgQueryService.getDatabaseStats();

    res.json({
      stats,
      status: 'Database is operational',
      databasePath: stats.databasePath,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error(`Error getting database stats: ${error.message}`);
    res.status(500).json({ error: `Failed to get database stats: ${error.message}` });
  }
});

/**
 * POST /parse
 * Parse EPG from URL or file
 */
router.post('/parse', async (req, res) => {
  // "Refresh EPG" now starts the background sync worker (workers/epgSync.js):
  // it downloads only changed files and keeps only the channels something
  // refers to, at low priority, outside this process.
  try {
    const { pid } = require('../../services/epgSyncService').startSync({ force: !!req.body?.force });
    res.json({
      status: 'EPG sync started',
      source: 'all sources',
      pid,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error(`EPG sync start error: ${error.message}`);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
