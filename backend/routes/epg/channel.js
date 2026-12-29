const express = require('express');
const router = express.Router();
const logger = require('../../utils/logger');
const postgresService = require('../../services/postgresService');
const epgQueryService = require('../../services/epgQueryService');

/**
 * GET /:sessionId
 * Get channel data by channelId
 */
router.get('/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { channelId } = req.query;

    if (!channelId) {
      return res.status(400).json({
        error: 'Channel ID is required',
        success: false
      });
    }

    logger.debug(`Getting EPG data for channel: ${channelId}`);

    try {
      const userId = req.user?.id;
      let epgChannelId = null;
      let matchSource = null;  // 'explicit' | 'bundled' | 'public' | null

      // ─── Precedence-aware EPG match resolution (post-035) ─────
      //
      //   Tier 1: explicit user match in epg_matches  — wins
      //   Tier 2: channel's tvg_id matches an epg_channels row in
      //           its source's BUNDLED EPG (epg_sources row owned
      //           by this iptv_source, id = `bundled_${source_id}`)
      //   Tier 3: channel's tvg_id matches an epg_channels row in
      //           any PUBLIC EPG (epg_sources rows NOT owned)
      //   Tier 4: no EPG.
      //
      // The bundled tier exists so that every channel gets default
      // EPG from its own provider the moment the IPTV source is
      // refreshed — no manual matching required. The explicit tier
      // is still authoritative when the user has overridden it
      // (e.g. mapped USA NHL Network to NHL Network from EPG Talk
      // Guide because the provider's bundled EPG had no program
      // data for that channel).

      // Tier 1: explicit match
      const explicitQuery = userId
        ? `SELECT epg_channel_id FROM epg_matches
             WHERE iptv_channel_id = $1 AND user_id = $2 LIMIT 1`
        : `SELECT epg_channel_id FROM epg_matches
             WHERE iptv_channel_id = $1 AND session_id = $2 LIMIT 1`;
      const explicitParams = [channelId, userId || sessionId];
      const explicitRes = await postgresService.query(explicitQuery, explicitParams);
      if (explicitRes.rows[0]) {
        epgChannelId = explicitRes.rows[0].epg_channel_id;
        matchSource = 'explicit';
        logger.debug(`[epg-precedence] ${channelId} → ${epgChannelId} (explicit)`);
      }

      // Tiers 2 + 3: tvg_id-driven lookup. Skip when an explicit
      // match already resolved.
      if (!epgChannelId) {
        const tvgRes = await postgresService.query(
          'SELECT tvg_id, source_id FROM iptv_channels WHERE channel_id = $1 LIMIT 1',
          [channelId]
        );
        const tvgId = tvgRes.rows[0]?.tvg_id || null;
        const iptvSrcId = tvgRes.rows[0]?.source_id || null;

        if (tvgId && iptvSrcId) {
          // Tier 2: bundled EPG owned by this iptv_source
          const bundledRes = await postgresService.query(
            `SELECT id FROM epg_channels
              WHERE id = $1 AND source_id = $2 LIMIT 1`,
            [tvgId, `bundled_${iptvSrcId}`]
          );
          if (bundledRes.rows[0]) {
            epgChannelId = bundledRes.rows[0].id;
            matchSource = 'bundled';
            logger.debug(`[epg-precedence] ${channelId} → ${epgChannelId} (bundled, source ${iptvSrcId})`);
          }
        }

        if (!epgChannelId && tvgId) {
          // Tier 3: any public EPG
          const publicRes = await postgresService.query(
            `SELECT id, source_id FROM epg_channels
              WHERE id = $1 AND source_id NOT LIKE 'bundled_%' LIMIT 1`,
            [tvgId]
          );
          if (publicRes.rows[0]) {
            epgChannelId = publicRes.rows[0].id;
            matchSource = 'public';
            logger.debug(`[epg-precedence] ${channelId} → ${epgChannelId} (public, source ${publicRes.rows[0].source_id})`);
          }
        }
      }

      if (!epgChannelId) {
        logger.debug(`[epg-precedence] no match found for ${channelId} (no explicit / no bundled / no public via tvg_id)`);
      }

      // Get channel info using the EPG channel ID
      const channelInfo = epgChannelId ? await epgQueryService.getChannelById(epgChannelId) : null;

      if (!channelInfo) {
        logger.debug(`No EPG channel data found for ${channelId}, returning empty EPG data`);
        return res.json({
          success: true,
          channelId,
          channelInfo: null,
          programs: [],
          message: 'No EPG data available for this channel'
        });
      }

      // Get time window: from now to 7 days later
      const now = new Date();
      const endDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

      logger.debug(`Searching for programs between ${now.toISOString()} and ${endDate.toISOString()} (7-day window)`);

      // Get programs for this channel
      const epgDatabaseService = require('../../services/epgDatabaseService');
      const programs = await epgDatabaseService.getProgramsByChannelId(epgChannelId, now, endDate);

      // Find current program
      const currentProgram = programs.find(p => {
        try {
          const startTime = new Date(p.start);
          const stopTime = new Date(p.stop);
          const currentTime = new Date();
          return startTime <= currentTime && stopTime >= currentTime;
        } catch (err) {
          return false;
        }
      });

      // Get sources list for context
      const sourcesResult = await postgresService.query('SELECT id, name FROM epg_sources ORDER BY name');
      const sourcesList = sourcesResult.rows;

      // Disable caching to ensure fresh EPG data
      res.set({
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0'
      });

      return res.json({
        success: true,
        channelId,
        channel: channelInfo,
        programs,
        currentProgram,
        sources: sourcesList,
        // Tells the UI which tier of the precedence chain (post-035)
        // produced the displayed EPG: 'explicit' (user-confirmed
        // match), 'bundled' (provider's own EPG, auto-applied via
        // tvg-id), or 'public' (any global EPG source). Null means
        // no match. The matcher panel uses this to render a small
        // "Source: bundled" badge so the user knows whether to
        // override.
        matchSource,
        timeWindow: {
          start: now.toISOString(),
          end: endDate.toISOString()
        }
      });
    } catch (error) {
      logger.error(`Error getting channel data: ${error.message}`);
      return res.status(500).json({
        error: `Failed to get channel data: ${error.message}`,
        success: false,
        channelId
      });
    }
  } catch (error) {
    logger.error(`Error in channel data endpoint: ${error.message}`);
    res.status(500).json({
      error: `Server error: ${error.message}`,
      success: false
    });
  }
});

module.exports = router;
