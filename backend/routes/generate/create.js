const fs = require('fs');
const path = require('path');
const logger = require('../../config/logger');
const { generateCredentials } = require('../../utils/storageUtils');
const { UPLOADS_DIR } = require('../../config/constants');
const postgresService = require('../../services/postgresService');
const publishedEpgService = require('../../services/publishedEpgService');
const liveEventsService = require('../../services/liveEventsService');
const { matchedChannelsFor } = require('./matchedChannels');
const { createLiveEventMatcher } = require('./liveEventMatcher');
const { getServerIpAddress } = require('./serverAddress');

/**
 * POST /api/generate
 * Generates new XTREAM credentials based on user's matched channels from database
 */
async function generate(req, res) {
  try {
    const userId = req.user?.id;

    if (!userId) {
      logger.error('Generate: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    logger.info(`Generating XTREAM credentials for user ${userId}`);

    // Get all matched channels for this user from PostgreSQL
    const matchedChannels = await matchedChannelsFor(userId);

    if (!matchedChannels || matchedChannels.length === 0) {
      logger.warn(`No matched channels found for user ${userId}`);
      return res.status(400).json({
        error: 'No matched channels found. Please match channels in the Guide first.',
        matchCount: 0
      });
    }

    logger.info(`Found ${matchedChannels.length} matched channels for user ${userId}`);

    // Fetch ALL events from database for LIVE prefix detection (not just currently live)
    // This allows us to pre-generate XMLTV with LIVE prefixes for scheduled events
    const liveEvents = await liveEventsService.getAllEvents();
    logger.info(`Loaded ${liveEvents.length} total events for LIVE prefix detection`);
    const matchesLiveEvent = createLiveEventMatcher(liveEvents);

    // Generate new credentials
    const { username, password } = generateCredentials();

    // Get server info for stream URLs
    const serverIp = getServerIpAddress();
    const port = process.env.PORT || 5001;
    const baseUrl = process.env.BASE_URL || `http://${serverIp}:${port}`;

    // Generate M3U playlist content with proxied stream URLs
    const m3uLines = ['#EXTM3U'];

    matchedChannels.forEach(channel => {
      // Build EXTINF line with channel metadata
      const tvgId = channel.epg_channel_id || '';
      const tvgName = channel.name;
      const tvgLogo = channel.logo || '';
      const groupTitle = channel.group_title || 'Matched Channels';

      m3uLines.push(
        `#EXTINF:-1 tvg-id="${tvgId}" tvg-name="${tvgName}" tvg-logo="${tvgLogo}" group-title="${groupTitle}",${tvgName}`
      );

      // Use proxied stream URL instead of direct URL
      const streamUrl = `${baseUrl}/api/xtream/stream/${encodeURIComponent(channel.iptv_channel_id)}?username=${username}&password=${password}`;
      m3uLines.push(streamUrl);
    });

    const m3uContent = m3uLines.join('\n');

    // Generate EPG XML content for matched channels
    const epgChannelIds = [...new Set(matchedChannels.map(ch => ch.epg_channel_id).filter(Boolean))];

    // Get EPG data from the EPG database
    let epgPrograms = [];
    if (epgChannelIds.length > 0) {
      const placeholders = epgChannelIds.map((_, i) => `$${i + 1}`).join(',');
      const result = await postgresService.query(`
        SELECT
          channel_id,
          title,
          TO_CHAR(start_time, 'YYYYMMDDHH24MISS') || ' +0000' as start,
          TO_CHAR(stop_time, 'YYYYMMDDHH24MISS') || ' +0000' as stop,
          description,
          categories as category
        FROM epg_programs
        WHERE channel_id IN (${placeholders})
        AND stop_time >= (NOW() AT TIME ZONE 'UTC')
        ORDER BY channel_id, start_time
        LIMIT 1000
      `, epgChannelIds);

      epgPrograms = result.rows || [];
      logger.info(`Fetched ${epgPrograms.length} EPG programs for XMLTV generation`);
    }

    // Generate dummy EPG programs for channels with use_dummy_epg=1
    // Note: PostgreSQL CASE returns integer, but pg library might convert to string
    const dummyEpgChannels = matchedChannels.filter(ch => ch.use_dummy_epg == 1 || ch.use_dummy_epg === true);

    if (dummyEpgChannels.length > 0) {
      logger.info(`Generating dummy EPG for ${dummyEpgChannels.length} channels`);

      const now = new Date();
      dummyEpgChannels.forEach(channel => {
        // Generate 7 days of dummy programs (3-hour blocks)
        for (let day = 0; day < 7; day++) {
          for (let hour = 0; hour < 24; hour += 3) {
            const startDate = new Date(now);
            startDate.setDate(startDate.getDate() + day);
            startDate.setHours(hour, 0, 0, 0);

            const stopDate = new Date(startDate);
            stopDate.setHours(stopDate.getHours() + 3);

            // Format as XMLTV timestamp: YYYYMMDDHHMMSS +TZTZ
            const formatXmltvTime = (date) => {
              const pad = (n) => String(n).padStart(2, '0');
              const year = date.getFullYear();
              const month = pad(date.getMonth() + 1);
              const dayNum = pad(date.getDate());
              const hours = pad(date.getHours());
              const minutes = pad(date.getMinutes());
              const seconds = pad(date.getSeconds());

              // Get timezone offset in minutes, then convert to +HHMM format
              const offsetMinutes = -date.getTimezoneOffset(); // Negative because getTimezoneOffset returns negative for positive offsets
              const offsetHours = Math.floor(Math.abs(offsetMinutes) / 60);
              const offsetMins = Math.abs(offsetMinutes) % 60;
              const offsetSign = offsetMinutes >= 0 ? '+' : '-';
              const offsetStr = `${offsetSign}${pad(offsetHours)}${pad(offsetMins)}`;

              return `${year}${month}${dayNum}${hours}${minutes}${seconds} ${offsetStr}`;
            };

            // Check if this dummy program should have LIVE prefix
            const programStartTime = startDate.getTime();
            const programStopTime = stopDate.getTime();

            const isLiveEvent = matchesLiveEvent(channel.name, channel.name, programStartTime, programStopTime);

            // Apply LIVE prefix if channel has enable_live_prefix and matches a live event
            const shouldAddLivePrefix = (channel.enable_live_prefix == 1 || channel.enable_live_prefix === true) && isLiveEvent;
            const title = shouldAddLivePrefix ? `ʟɪᴠᴇ ${channel.name}` : channel.name;

            epgPrograms.push({
              channel_id: channel.epg_channel_id || `dummy_${channel.iptv_channel_id}`,
              title: title,
              start: formatXmltvTime(startDate),
              stop: formatXmltvTime(stopDate),
              description: `Streaming on ${channel.name}`,
              category: channel.group_title || 'Live TV'
            });
          }
        }
      });
      logger.debug(`Added dummy EPG: ${epgPrograms.length} total programs (real + dummy)`);
    }

    // Save M3U file only (XMLTV is now generated dynamically from database)
    const credentialId = `${userId}_${Date.now()}`;
    const m3uFilePath = path.join(UPLOADS_DIR, `${credentialId}.m3u`);

    fs.writeFileSync(m3uFilePath, m3uContent);

    // Store credentials in PostgreSQL for XTREAM API access
    const credentialResult = await postgresService.query(`
      INSERT INTO credentials
      (user_id, username, password, m3u_file, created_at, updated_at)
      VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT (username) DO UPDATE SET
        password = EXCLUDED.password,
        m3u_file = EXCLUDED.m3u_file,
        updated_at = CURRENT_TIMESTAMP
      RETURNING id
    `, [userId, username, password, m3uFilePath]);

    const dbCredentialId = credentialResult.rows[0].id;

    // Publish EPG data to database (replaces static XMLTV file for dynamic serving)
    logger.debug(`Publishing EPG to database for credential ${dbCredentialId}`);
    try {
      // Transform epgPrograms to include channel metadata for published_epg table
      const epgProgramsWithMetadata = epgPrograms.map(prog => {
        // Find matching channel info
        const channel = matchedChannels.find(ch =>
          (ch.epg_channel_id && ch.epg_channel_id === prog.channel_id) ||
          (`dummy_${ch.iptv_channel_id}` === prog.channel_id)
        );

        return {
          ...prog,
          iptv_channel_id: channel ? channel.iptv_channel_id : prog.channel_id,
          epg_channel_id: prog.channel_id,
          channel_name: channel ? channel.name : prog.title,
          logo_url: channel ? channel.logo : null
        };
      });

      await publishedEpgService.publishEpgForCredential(
        dbCredentialId,
        userId,
        matchedChannels,
        epgProgramsWithMetadata
      );
      logger.info(`Successfully published ${epgProgramsWithMetadata.length} EPG programs to database`);
    } catch (publishError) {
      logger.warn(`Error publishing EPG to database, falling back to XMLTV file: ${publishError.message}`);
      // Continue anyway - XMLTV file is still written as fallback
    }

    // XTREAM API server URL (base URL without credentials)
    const xtreamServerUrl = `${baseUrl}/api/xtream`;

    // Full M3U and EPG URLs (for reference/download)
    const m3uUrl = `${baseUrl}/api/xtream/get.php?username=${username}&password=${password}&type=m3u_plus&output=ts`;
    const epgUrl = `${baseUrl}/api/xtream/xmltv.php?username=${username}&password=${password}`;

    logger.debug(`Using base URL: ${baseUrl} (server IP: ${serverIp})`);
    logger.info(`Generated XTREAM credentials for user ${userId}: ${matchedChannels.length} channels`);

    res.json({
      xtreamUrl: xtreamServerUrl,      // Base XTREAM server URL
      xtreamEpgUrl: epgUrl,             // EPG URL with credentials
      m3uUrl: m3uUrl,                   // Direct M3U URL (for download)
      username,
      password,
      channelCount: matchedChannels.length,
      downloadUrl: `/api/download/${credentialId}`,
      notes: `Generated with ${matchedChannels.length} matched channels`
    });
  } catch (error) {
    logger.error('Generate failed', { error: error.message, stack: error.stack });
    res.status(500).json({ error: error.message });
  }
}

module.exports = generate;
