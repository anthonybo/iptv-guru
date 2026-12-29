const express = require('express');
const router = express.Router();
const logger = require('../../utils/logger');
const postgresService = require('../../services/postgresService');
const epgMatchService = require('../../services/epgMatchService');

/**
 * IPTV Editor Endpoints - User-authenticated endpoints for editing matched channels
 */

/**
 * GET /matched-channels
 * Get all matched channels for the authenticated user (for IPTV Editor)
 */
router.get('/matched-channels', async (req, res) => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      logger.error('Get matched channels: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Two steps, never a join of epg_matches to the partitioned iptv_channels:
    // that join had no source to prune on, so it probed all ~216 partitions
    // for every match (8,000 index lookups for 38 matches, 30s timeouts under
    // disk contention), and because channel_id repeats across accounts it also
    // returned other accounts' channels (32 rows for 4 live matches).
    // 1) Resolve each match on iptv_channels_search, keyed (source_id,
    //    channel_id): the match's own source, else one of this user's.
    const result = await postgresService.query(`
      SELECT
        m.id as match_id,
        m.iptv_channel_id,
        c.name as iptv_channel_name,
        m.epg_channel_id,
        CASE WHEN m.use_dummy_epg THEN 1 ELSE 0 END as use_dummy_epg,
        c.source_id,
        c.name,
        c.logo_url as logo,
        c.stream_url as url,
        c.group_title,
        s.name as source_name
      FROM epg_matches m
      JOIN LATERAL (
        SELECT * FROM iptv_channels_search cs
         WHERE cs.channel_id = m.iptv_channel_id
           AND cs.source_id = ANY(CASE WHEN m.iptv_source_id IS NOT NULL THEN ARRAY[m.iptv_source_id]
                 ELSE ARRAY(SELECT id FROM iptv_sources WHERE user_id = $1) END)
         LIMIT 1
      ) c ON true
      JOIN iptv_sources s ON c.source_id = s.id
      WHERE m.user_id = $1
      ORDER BY c.name
    `, [userId]);

    // 2) The two columns only iptv_channels has, for exactly those rows. The
    //    source ids are values here, so the planner opens only their partitions.
    if (result.rows.length > 0) {
      const extra = await postgresService.query(`
        SELECT id, channel_id, source_id, enable_live_prefix
          FROM iptv_channels
         WHERE source_id = ANY($1::int[]) AND channel_id = ANY($2::text[])
      `, [[...new Set(result.rows.map((r) => r.source_id))], [...new Set(result.rows.map((r) => r.iptv_channel_id))]]);
      const byKey = new Map(extra.rows.map((r) => [`${r.source_id}|${r.channel_id}`, r]));
      for (const row of result.rows) {
        const c = byKey.get(`${row.source_id}|${row.iptv_channel_id}`);
        row.iptv_channel_table_id = c ? c.id : null;
        row.enable_live_prefix = c && c.enable_live_prefix ? 1 : 0;
      }
    }

    const channels = result.rows;

    res.json({
      channels,
      count: channels.length
    });
  } catch (error) {
    logger.error('Error fetching matched channels for editor:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /matched-channels-with-programs
 * Get all channels that have been matched with EPG data, along with their programs (auth required)
 */
router.get('/matched-channels-with-programs', async (req, res) => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      logger.error('Get matched channels with programs: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    const result = await epgMatchService.getMatchedChannelsWithPrograms(userId);

    // Disable caching for this endpoint to ensure fresh data after matches
    res.set({
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0'
    });

    return res.json(result);
  } catch (error) {
    logger.error(`Error getting matched channels: ${error.message}`);
    return res.status(500).json({
      error: `Failed to get matched channels: ${error.message}`
    });
  }
});

/**
 * PUT /matched-channels/:channelId
 * Update channel metadata
 */
router.put('/matched-channels/:channelId', async (req, res) => {
  try {
    const userId = req.user?.id;
    const { channelId } = req.params;
    const { name, logo, group_title } = req.body;

    if (!userId) {
      logger.error('Update channel: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Update the channel in iptv_channels table
    await postgresService.query(`
      UPDATE iptv_channels
      SET name = $1, logo_url = $2, group_title = $3
      WHERE channel_id = $4
      AND source_id IN (
        SELECT s.id FROM iptv_sources s WHERE s.user_id = $5
      )
    `, [name, logo, group_title, channelId, userId]);

    logger.info(`Updated channel ${channelId} for user ${userId}`);

    res.json({
      success: true,
      message: 'Channel updated successfully'
    });
  } catch (error) {
    logger.error('Error updating channel:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * DELETE /matched-channels/:matchId
 * Remove a specific match by match ID
 */
router.delete('/matched-channels/:matchId', async (req, res) => {
  try {
    const userId = req.user?.id;
    const { matchId } = req.params;

    if (!userId) {
      logger.error('Delete matched channel: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Delete the specific match by ID (ensure it belongs to this user)
    const result = await postgresService.query(`
      DELETE FROM epg_matches
      WHERE id = $1 AND user_id = $2
    `, [matchId, userId]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Match not found' });
    }

    logger.info(`Removed match ID ${matchId} for user ${userId}`);

    res.json({
      success: true,
      message: 'Channel match removed'
    });
  } catch (error) {
    logger.error('Error deleting matched channel:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * PUT /matched-channels/:matchId/dummy-epg
 * Toggle dummy EPG for a specific match
 */
router.put('/matched-channels/:matchId/dummy-epg', async (req, res) => {
  try {
    const userId = req.user?.id;
    const { matchId } = req.params;
    const { useDummyEpg } = req.body;

    if (!userId) {
      logger.error('Toggle dummy EPG: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (typeof useDummyEpg !== 'boolean') {
      return res.status(400).json({ error: 'useDummyEpg must be a boolean' });
    }

    // Update the dummy EPG flag for this match
    const result = await postgresService.query(`
      UPDATE epg_matches
      SET use_dummy_epg = $1
      WHERE id = $2 AND user_id = $3
    `, [useDummyEpg ? 1 : 0, matchId, userId]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Match not found' });
    }

    logger.info(`${useDummyEpg ? 'Enabled' : 'Disabled'} dummy EPG for match ID ${matchId} (user ${userId})`);

    res.json({
      success: true,
      message: `Dummy EPG ${useDummyEpg ? 'enabled' : 'disabled'}`,
      useDummyEpg
    });
  } catch (error) {
    logger.error('Error toggling dummy EPG:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /channel-programs/:channelId
 * Get EPG programs for a specific channel
 */
router.get('/channel-programs/:channelId', async (req, res) => {
  try {
    const { channelId } = req.params;

    if (!channelId) {
      return res.status(400).json({ error: 'Channel ID is required' });
    }

    const result = await postgresService.query(`
      SELECT
        channel_id,
        title,
        start_time AT TIME ZONE 'UTC' as start,
        stop_time AT TIME ZONE 'UTC' as stop,
        description,
        categories as category
      FROM epg_programs
      WHERE channel_id = $1
      AND stop_time >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '2 hours'
      ORDER BY start_time
      LIMIT 50
    `, [channelId]);

    const programs = result.rows || [];

    res.json({
      programs,
      count: programs.length
    });
  } catch (error) {
    logger.error('Error fetching channel programs:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /matched-channels/batch-update-category
 * Rename a category for all channels
 */
router.post('/matched-channels/batch-update-category', async (req, res) => {
  try {
    const userId = req.user?.id;
    const { oldCategory, newCategory } = req.body;

    if (!userId) {
      logger.error('Batch update category: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!oldCategory || !newCategory) {
      return res.status(400).json({ error: 'Old and new category names required' });
    }

    // Update all channels in the category for this user
    const result = await postgresService.query(`
      UPDATE iptv_channels
      SET group_title = $1
      WHERE group_title = $2
      AND source_id IN (
        SELECT s.id FROM iptv_sources s WHERE s.user_id = $3
      )
    `, [newCategory, oldCategory, userId]);

    logger.info(`Renamed category "${oldCategory}" to "${newCategory}" for user ${userId}, ${result.rowCount} channels updated`);

    res.json({
      success: true,
      message: `Category renamed, ${result.rowCount} channels updated`
    });
  } catch (error) {
    logger.error('Error batch updating category:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
