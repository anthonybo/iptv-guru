const logger = require('../../config/logger');
const { generateXmltvFromDatabase } = require('../../utils/xmltvGenerator');
const { getMatchedChannelRows, getRecentProgramsForMatches } = require('../../services/epgMatchService');
const { validateCredentials } = require('./credentials');

/**
 * GET /api/xtream/xmltv.php
 * Xtream-compatible endpoint for EPG data
 */
async function xmltv(req, res) {
  const { username, password } = req.query;

  if (!username || !password) {
    logger.error('Missing credentials for XTREAM EPG');
    return res.status(400).send('Missing username or password');
  }

  const credential = await validateCredentials(username, password);

  if (!credential) {
    logger.error('Invalid credentials for XTREAM EPG', { username });
    return res.status(403).send('Invalid credentials');
  }

  logger.debug('Serving XTREAM EPG', { username, credentialId: credential.id });

  // Generate XMLTV from database (replaces static file)
  try {
    // Get matched channels with dummy EPG flags and live prefix settings
    const matchedChannels = (await getMatchedChannelRows(credential.user_id))
      .map((ch) => ({ ...ch, channel_name: ch.name }));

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

    // Get LIVE EPG data for channels with real EPG
    // Programs for the channels with real EPG, from the last 12 hours on.
    let epgData = await getRecentProgramsForMatches(matchedChannels);

    // Generate dummy EPG for channels with use_dummy_epg=true
    const dummyChannels = matchedChannels.filter(ch => ch.use_dummy_epg === true);
    if (dummyChannels.length > 0) {
      logger.debug(`Generating dummy EPG for ${dummyChannels.length} channels`);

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
            const isLiveEvent = matchesLiveEvent(channel.channel_name, programStartTime, programStopTime);

            // Apply LIVE prefix if channel has enable_live_prefix and matches a live event
            const shouldAddLivePrefix = (channel.enable_live_prefix === true || channel.auto_detect_live === true) && isLiveEvent;
            const title = shouldAddLivePrefix ? `ʟɪᴠᴇ ${channel.channel_name}` : channel.channel_name;

            epgData.push({
              iptv_channel_id: channel.iptv_channel_id,
              epg_channel_id: channel.epg_channel_id || `dummy_${channel.iptv_channel_id}`,
              channel_name: channel.channel_name,
              logo_url: channel.logo_url,
              title: title,
              description: `Streaming on ${channel.channel_name}`,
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
      logger.warn('No EPG data found for credential', { credentialId: credential.id });
      // Return empty but valid XMLTV
      const emptyXmltv = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE tv SYSTEM "xmltv.dtd">\n<tv generator-info-name="IPTV Guru"></tv>';
      res.set('Content-Type', 'application/xml');
      res.set('Content-Disposition', `attachment; filename="epg_${username}.xml"`);
      return res.send(emptyXmltv);
    }

    // Generate XMLTV from live database + dummy data
    const xmltvContent = generateXmltvFromDatabase(epgData);

    res.set('Content-Type', 'application/xml');
    res.set('Content-Disposition', `attachment; filename="epg_${username}.xml"`);
    res.send(xmltvContent);

    logger.info(`Served XMLTV for credential ${credential.id}: ${epgData.length} programs`);
  } catch (error) {
    logger.error('Error generating XMLTV from database:', error);
    res.status(500).send('Error generating EPG');
  }
}

module.exports = xmltv;
