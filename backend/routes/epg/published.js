const express = require('express');
const router = express.Router();
const logger = require('../../utils/logger');
const postgresService = require('../../services/postgresService');
const epgMatchService = require('../../services/epgMatchService');

/**
 * GET /published-channels-with-programs
 * Returns matched channels with EPG programs from the PUBLISHED EPG database
 */
router.get('/published-channels-with-programs', async (req, res) => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      logger.error('Get published channels: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Get user's published credentials from PostgreSQL
    const credResult = await postgresService.query(
      'SELECT * FROM credentials WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [userId]
    );

    const credential = credResult.rows[0];

    if (!credential) {
      return res.status(404).json({
        error: 'No published IPTV data found. Please generate credentials in the Credentials tab first.',
        channels: []
      });
    }

    // Matched channels, one per match from its own account, and their programs
    // from the last 12 hours on (see epgMatchService.getMatchedChannelRows).
    const matchRows = await epgMatchService.getMatchedChannelRows(userId);
    const matchedChannels = matchRows.map((ch) => ({
      id: ch.iptv_channel_id,
      iptv_channel_name: ch.name,
      logo: ch.logo_url,
      url: ch.stream_url,
      group_title: ch.group_title,
      enable_live_prefix: ch.enable_live_prefix,
      epg_channel_id: ch.epg_channel_id,
      use_dummy_epg: ch.use_dummy_epg,
      auto_detect_live: ch.auto_detect_live
    }));
    let epgData = await epgMatchService.getRecentProgramsForMatches(matchRows);

    logger.debug(`Published channels query returned ${epgData.length} programs for user ${userId}`);

    // Load live events for LIVE prefix detection
    const liveEventsService = require('../../services/liveEventsService');
    const liveEvents = await liveEventsService.getAllEvents();

    // Helper function to check if a program matches a live event
    const matchesLiveEvent = (channelName, programStartTime, programStopTime) => {
      if (!liveEvents || liveEvents.length === 0) return false;

      for (const event of liveEvents) {
        const eventStart = new Date(event.event_start).getTime();
        const eventEnd = new Date(event.event_end).getTime();

        // Check if program time overlaps with event time
        if (programStartTime < eventEnd && programStopTime > eventStart) {
          // Simple check: does channel name contain team names?
          const homeTeam = (event.home_team || '').toLowerCase();
          const awayTeam = (event.away_team || '').toLowerCase();
          const channelLower = channelName.toLowerCase();

          if ((homeTeam && channelLower.includes(homeTeam)) ||
              (awayTeam && channelLower.includes(awayTeam))) {
            return true;
          }
        }
      }
      return false;
    };

    // Generate dummy EPG for channels with use_dummy_epg=true
    const dummyChannels = matchedChannels.filter(ch => ch.use_dummy_epg === true);
    if (dummyChannels.length > 0) {
      logger.info(`Generating dummy EPG for ${dummyChannels.length} channels in published guide`);

      const now = new Date();
      dummyChannels.forEach(channel => {
        // Generate 7 days of dummy programs (3-hour blocks)
        for (let day = 0; day < 7; day++) {
          for (let hour = 0; hour < 24; hour += 3) {
            const startDate = new Date(now);
            startDate.setUTCDate(startDate.getUTCDate() + day);
            startDate.setUTCHours(hour, 0, 0, 0);

            const stopDate = new Date(startDate);
            stopDate.setUTCHours(stopDate.getUTCHours() + 3);

            // Format as PostgreSQL timestamp string
            const formatTimestamp = (date) => {
              const pad = (n) => String(n).padStart(2, '0');
              return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
            };

            // Check if this time slot overlaps with a live event
            const programStartTime = startDate.getTime();
            const programStopTime = stopDate.getTime();
            const isLiveEvent = matchesLiveEvent(channel.iptv_channel_name, programStartTime, programStopTime);

            // Apply LIVE prefix if channel has enable_live_prefix and matches a live event
            const shouldAddLivePrefix = (channel.enable_live_prefix === true || channel.auto_detect_live === true) && isLiveEvent;
            const title = shouldAddLivePrefix ? `ʟɪᴠᴇ ${channel.iptv_channel_name}` : channel.iptv_channel_name;

            epgData.push({
              iptv_channel_id: channel.id,
              epg_channel_id: channel.epg_channel_id || `dummy_${channel.id}`,
              channel_name: channel.iptv_channel_name,
              logo_url: channel.logo,
              title: title,
              description: `Streaming on ${channel.iptv_channel_name}`,
              start_time: formatTimestamp(startDate),
              stop_time: formatTimestamp(stopDate),
              categories: 'Live TV'
            });
          }
        }
      });

      logger.debug(`Total programs after adding dummy EPG: ${epgData.length}`);
    }

    if (!epgData || epgData.length === 0) {
      return res.status(404).json({
        error: 'No EPG data found. Your EPG data may need to refresh.',
        channels: []
      });
    }

    // Convert PostgreSQL timestamp to ISO format for frontend
    const toISOString = (timestamp) => {
      if (!timestamp) return '';
      // Handle both Date objects and string timestamps
      if (timestamp instanceof Date) {
        return timestamp.toISOString();
      }
      // String timestamp like "2025-11-19 04:35:00" - convert to ISO
      if (typeof timestamp === 'string') {
        return timestamp.replace(' ', 'T') + '.000Z';
      }
      return '';
    };

    // Build response with programs from database
    const channelsWithPrograms = matchedChannels.map(channel => {
      // Find programs for this channel from live EPG
      const channelPrograms = epgData
        .filter(row => row.iptv_channel_id === channel.id)
        .map(row => ({
          title: row.title || 'Unknown',
          description: row.description || null,
          start: toISOString(row.start_time), // Return ISO format for frontend
          stop: toISOString(row.stop_time),   // Return ISO format for frontend
          category: row.categories || null
        }));

      return {
        id: channel.id,
        name: channel.iptv_channel_name,
        epgId: channel.epg_channel_id,
        logo: channel.logo,
        url: channel.url,
        groupTitle: channel.group_title,
        useDummyEpg: Boolean(channel.use_dummy_epg),
        programs: channelPrograms
      };
    });

    // Log detailed stats
    const totalPrograms = channelsWithPrograms.reduce((sum, ch) => sum + ch.programs.length, 0);
    logger.info(`Returning ${channelsWithPrograms.length} published channels with ${totalPrograms} programs for user ${userId}`);

    res.json({
      channels: channelsWithPrograms,
      count: channelsWithPrograms.length
    });
  } catch (error) {
    logger.error('Error getting published channels with programs:', {
      message: error.message,
      stack: error.stack,
      userId: req.user?.id
    });
    res.status(500).json({
      error: error.message,
      details: error.stack,
      channels: []
    });
  }
});

module.exports = router;
