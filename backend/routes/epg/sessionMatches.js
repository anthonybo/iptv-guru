/** A session's guide sources, and saving or removing a match. */
const express = require('express');
const router = express.Router();
const logger = require('../../utils/logger');
const sessionStorage = require('../../utils/session');
const epgSourceService = require('../../services/epgSourceService');
const epgMatchService = require('../../services/epgMatchService');

/**
 * GET /:sessionId/sources
 * Get all EPG sources for a session
 */
router.get('/:sessionId/sources', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user?.id;

    logger.info(`Getting EPG sources for session ${sessionId}, user ${userId || 'none'}`);

    if (!sessionId) {
      return res.status(400).json({ error: 'Session ID is required' });
    }

    const sources = await epgSourceService.getEpgSourcesWithStats(userId);

    // Filter to only enabled sources if requested
    const enabledOnly = req.query.enabled === 'true';
    const filteredSources = enabledOnly ? sources.filter(s => s.enabled) : sources;

    return res.json({
      success: true,
      sessionId,
      sources: filteredSources,
      count: filteredSources.length,
      totalAvailable: sources.length,
      enabledCount: sources.filter(s => s.enabled).length,
      message: `Retrieved ${filteredSources.length} EPG sources (${sources.filter(s => s.enabled).length} enabled)`
    });
  } catch (error) {
    logger.error(`Error getting EPG sources: ${error.message}`);
    return res.status(500).json({
      error: `Failed to get EPG sources: ${error.message}`,
      success: false
    });
  }
});

/**
 * POST /:sessionId/match
 * Match an EPG channel to an M3U channel and save to session
 */
router.post('/:sessionId/match', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { epgChannel, m3uChannel, useDummyEpg } = req.body;

    logger.info(`Matching EPG channel to M3U channel in session ${sessionId}${useDummyEpg ? ' (with dummy EPG)' : ''}`);

    if (!sessionId) {
      return res.status(400).json({ error: 'Session ID is required' });
    }

    if (!epgChannel || !m3uChannel) {
      return res.status(400).json({
        error: 'Both epgChannel and m3uChannel are required',
        received: { hasEpgChannel: !!epgChannel, hasM3uChannel: !!m3uChannel }
      });
    }

    // Save match to database first: a match that isn't saved must not look saved
    await epgMatchService.saveMatch(sessionId, req.user?.id, m3uChannel.id, epgChannel.id, useDummyEpg, m3uChannel.sourceId);

    // Sessions live in memory: after a restart the page still sends the one it has, so start it again.
    const session = await sessionStorage.getSession(sessionId)
      || await sessionStorage.createSession(sessionId, { data: { channels: [] } });
    if (!session.data) session.data = {};
    if (!session.data.matches) session.data.matches = [];

    // Check if match already exists and update or add new
    const existingMatchIndex = session.data.matches.findIndex(
      match => match.m3uChannel.id === m3uChannel.id
    );

    if (existingMatchIndex !== -1) {
      // Update existing match
      session.data.matches[existingMatchIndex] = { epgChannel, m3uChannel };
      logger.info(`Updated existing match for channel ${m3uChannel.name}`);
    } else {
      // Add new match
      session.data.matches.push({ epgChannel, m3uChannel });
      logger.info(`Added new match for channel ${m3uChannel.name} with EPG ${epgChannel.name}`);
    }

    // Update session
    await sessionStorage.updateSession(sessionId, session);

    return res.json({
      success: true,
      sessionId,
      message: `EPG channel ${epgChannel.name} matched to M3U channel ${m3uChannel.name}`,
      matchCount: session.data.matches.length
    });
  } catch (error) {
    logger.error(`Error matching channels: ${error.message}`);
    return res.status(500).json({
      error: `Failed to match channels: ${error.message}`,
      success: false
    });
  }
});

/**
 * DELETE /:sessionId/match/:iptvChannelId
 * Remove a match for an IPTV channel
 */
router.delete('/:sessionId/match/:iptvChannelId', async (req, res) => {
  try {
    const { sessionId, iptvChannelId } = req.params;
    const userId = req.user?.id;

    logger.info(`Deleting match for channel ${iptvChannelId} in session ${sessionId}${userId ? ` (user ${userId})` : ''}`);

    await epgMatchService.deleteMatch(sessionId, userId, iptvChannelId);

    return res.json({
      success: true,
      message: 'Match deleted successfully'
    });
  } catch (error) {
    logger.error(`Error deleting match: ${error.message}`);
    return res.status(500).json({
      error: `Failed to delete match: ${error.message}`,
      success: false
    });
  }
});

module.exports = router;
