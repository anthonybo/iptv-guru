/** Categories and channel search for a session. */
const express = require('express');
const router = express.Router();
const logger = require('../../utils/logger');
const sessionStorage = require('../../utils/session');
const epgQueryService = require('../../services/epgQueryService');

/**
 * GET /:sessionId/categories
 * Get categories for session
 */
router.get('/:sessionId/categories', async (req, res) => {
  try {
    const { sessionId } = req.params;

    logger.debug(`REQUEST RECEIVED for categories: sessionId=${sessionId}`);

    if (!sessionId) {
      return res.status(400).json({ error: 'Session ID is required' });
    }

    const session = await sessionStorage.getSession(sessionId);
    const categories = epgQueryService.getCategories(session);

    return res.json({
      success: true,
      sessionId,
      categories,
      count: categories.length
    });
  } catch (error) {
    logger.error(`Error getting categories: ${error.message}`);
    return res.status(500).json({ error: `Failed to get categories: ${error.message}` });
  }
});

/**
 * GET /:sessionId/search
 * Search for channels across EPG sources with session
 */
router.get('/:sessionId/search', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { term } = req.query;

    logger.info(`Search requested for session ${sessionId}, term: ${term}`);

    if (!sessionId) {
      return res.status(400).json({ error: 'Session ID is required' });
    }

    if (!term || term.length < 2) {
      return res.status(400).json({ error: 'Search term must be at least 2 characters' });
    }

    const results = await epgQueryService.searchChannels(term);
    const stats = await epgQueryService.getDatabaseStats();

    return res.json({
      results,
      term,
      sessionId,
      sourceCount: stats.sourceCount,
      channelCount: stats.channelCount,
      matches: results.length,
      message: results.length > 0
        ? `Found ${results.length} matches for "${term}"`
        : `No matches found for "${term}"`
    });
  } catch (error) {
    logger.error(`Error searching EPG data: ${error.message}`);
    res.status(500).json({ error: `Search error: ${error.message}` });
  }
});

module.exports = router;
