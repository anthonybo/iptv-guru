const fetch = require('node-fetch');
const logger = require('../../config/logger');
const iptvDatabaseService = require('../../services/iptvDatabase');
const { fetchForPlayer, closeWhenIdle, XTREAM_IDLE_MS } = require('../stream/upstream');
const metricsService = require('../../services/metricsService');
const { httpAgent, httpsAgent } = require('./agents');
const { validateCredentials } = require('./credentials');

/**
 * GET /api/xtream/stream/:channelId
 * Proxy stream for a channel with XTREAM credentials (used by M3U)
 */
async function channelStream(req, res) {
  try {
    const { channelId } = req.params;
    const { username, password } = req.query;

    logger.debug(`[STREAM] Incoming request for channel: ${channelId}`);

    if (!username || !password) {
      logger.error('[STREAM] Missing credentials for XTREAM stream');
      return res.status(400).json({ error: 'Missing username or password' });
    }

    const credential = await validateCredentials(username, password);

    if (!credential) {
      logger.error(`[STREAM] Invalid credentials for XTREAM stream`);
      return res.status(403).json({ error: 'Invalid credentials' });
    }

    logger.debug(`[STREAM] Valid credentials for user ${credential.user_id}, fetching channel ${channelId}`);

    // Get the channel from the database
    const db = await iptvDatabaseService.connect();

    const channel = await new Promise((resolve, reject) => {
      db.get(`
        SELECT
          c.channel_id,
          c.name,
          c.logo_url as logo,
          c.stream_url as url,
          c.group_title,
          c.source_username,
          c.source_password,
          c.source_mac,
          c.source_type,
          s.user_id
        FROM iptv_channels c
        JOIN iptv_sources s ON c.source_id = s.id
        WHERE c.channel_id = ? AND s.user_id = ?
      `, [channelId, credential.user_id], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });

    if (!channel) {
      logger.error(`[STREAM] Channel not found or not owned by user: ${channelId} (user_id: ${credential.user_id})`);
      return res.status(404).json({ error: 'Channel not found' });
    }

    if (!channel.url) {
      logger.error(`[STREAM] No stream URL for channel ${channelId}`);
      return res.status(400).json({ error: 'No stream URL for this channel' });
    }

    logger.info(`[STREAM] Proxying stream for channel: ${channel.name} from URL: ${channel.url}`);

    // Handle Stalker portal URLs - request FRESH link from portal
    let streamUrl = channel.url;
    if (channel.url.includes('portal.php') && channel.url.includes('action=create_link')) {
      try {
        logger.info(`[STREAM] Requesting fresh Stalker link from portal...`);

        // Make request to create_link to get fresh token
        const createLinkResponse = await fetch(channel.url, {
          method: 'GET',
          headers: {
            'User-Agent': 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3',
            'X-User-Agent': 'Model: MAG250; Link: WiFi',
            'Cookie': `mac=${channel.source_mac || '00:1A:79:00:00:00'}; stb_lang=en; timezone=America/New_York`
          },
          agent: channel.url.startsWith('https') ? httpsAgent : httpAgent
        });

        if (createLinkResponse.ok) {
          const linkData = await createLinkResponse.json();
          logger.info(`[STREAM] create_link response:`, linkData);

          if (linkData && linkData.js && linkData.js.cmd) {
            const freshCmd = linkData.js.cmd;
            const match = freshCmd.match(/ffmpeg\s+(.+)/);
            if (match && match[1]) {
              let freshUrl = match[1];
              logger.info(`[STREAM] Got FRESH Stalker stream URL: ${freshUrl}`);

              // Extract play_token from fresh URL
              const freshTokenMatch = freshUrl.match(/play_token=([^&]+)/);
              const freshToken = freshTokenMatch ? freshTokenMatch[1] : null;

              // Extract stream ID from ORIGINAL cmd parameter in channel.url
              // Some Stalker portals return empty stream parameter in create_link response
              const originalCmdMatch = channel.url.match(/cmd=([^&]+)/);
              if (originalCmdMatch && freshToken) {
                const originalCmd = decodeURIComponent(originalCmdMatch[1]);
                logger.info(`[STREAM] Original cmd: ${originalCmd}`);
                const originalStreamMatch = originalCmd.match(/stream=([^&]+)/);
                const originalStreamId = originalStreamMatch ? originalStreamMatch[1] : null;

                if (originalStreamId) {
                  // Check if fresh URL has empty stream parameter
                  if (freshUrl.includes('stream=&') || freshUrl.match(/stream=(?:&|$)/)) {
                    logger.info(`[STREAM] Portal returned empty stream ID - using original stream ID: ${originalStreamId}`);
                    freshUrl = freshUrl.replace(/stream=(&|$)/, `stream=${originalStreamId}$1`);
                    logger.info(`[STREAM] Fixed stream URL: ${freshUrl}`);
                  }
                }
              }

              streamUrl = freshUrl;
            }
          }
        } else {
          logger.warn(`[STREAM] Failed to get fresh link: ${createLinkResponse.status}`);
          // Fall back to parsing stored URL
          const url = new URL(channel.url);
          const cmd = url.searchParams.get('cmd');
          if (cmd) {
            const match = cmd.match(/ffmpeg\s+(.+)/);
            if (match && match[1]) {
              streamUrl = match[1];
              logger.info(`[STREAM] Using stored Stalker stream URL: ${streamUrl}`);
            }
          }
        }

        // Replace localhost with actual server address if needed
        if (streamUrl.includes('localhost')) {
          const sourceUrl = new URL(channel.url);
          const serverAddress = `${sourceUrl.protocol}//${sourceUrl.host}`;
          streamUrl = streamUrl.replace(/http:\/\/localhost/g, serverAddress);
          logger.info(`[STREAM] Replaced localhost with server address: ${streamUrl}`);
        }
      } catch (error) {
        logger.error(`Error getting fresh Stalker link: ${error.message}`);
      }
    }

    // Set streaming headers
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Access-Control-Allow-Origin', '*');

    // Fetch and proxy the stream
    const { PassThrough } = require('stream');

    // Set headers based on source type
    const streamHeaders = {};

    // For Stalker streams, include proper authentication headers
    if (channel.source_type === 'stalker') {
      streamHeaders['User-Agent'] = 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3';
      streamHeaders['X-User-Agent'] = 'Model: MAG250; Link: WiFi';

      if (channel.source_mac) {
        streamHeaders['Cookie'] = `mac=${channel.source_mac}; stb_lang=en; timezone=America/New_York`;
      }
    } else {
      // For XTREAM and other sources, use standard browser User-Agent
      streamHeaders['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/96.0.4664.110 Safari/537.36';
    }

    const streamResponse = await fetchForPlayer(streamUrl, {
      method: 'GET',
      headers: streamHeaders,
      timeout: 60000,
      agent: streamUrl.startsWith('https') ? httpsAgent : httpAgent
    }, res);

    if (!streamResponse.ok) {
      logger.error(`Failed to fetch stream: ${streamResponse.status} ${streamResponse.statusText}`);
      return res.status(502).json({
        error: 'Failed to fetch stream from source',
        status: streamResponse.status,
        message: streamResponse.statusText
      });
    }

    const passThrough = new PassThrough();

    // Track stream start for metrics
    const streamKey = `xtream_direct_${channelId}_${Date.now()}`;
    metricsService.trackStreamStart(streamKey, {
      channel: channel.name,
      channelId: channelId,
      source: channel.source_name || channel.source_type || 'XTREAM',
      sourceId: channel.source_id,
      user: null,
      userId: null,
      ip: req.ip || req.connection.remoteAddress,
      type: 'xtream_direct'
    });

    // Track bandwidth as data flows
    passThrough.on('data', (chunk) => {
      metricsService.trackBandwidth(streamKey, chunk.length, 0);
    });

    // Handle errors on the source stream
    streamResponse.body.on('error', (err) => {
      logger.error(`Source stream error for channel ${channelId}: ${err.message}`);
      metricsService.trackStreamEnd(streamKey);
      passThrough.destroy(err);
    });

    // Handle errors on the response stream
    res.on('error', (err) => {
      logger.error(`Response stream error for channel ${channelId}: ${err.message}`);
      metricsService.trackStreamEnd(streamKey);
      streamResponse.body.destroy();
      passThrough.destroy();
    });

    // Handle client disconnect
    req.on('close', () => {
      try {
        logger.info(`Stream closed for channel ${channelId}`);
        metricsService.trackStreamEnd(streamKey);
        streamResponse.body.destroy();
        passThrough.destroy();
      } catch (err) {
        logger.error(`Error closing stream: ${err.message}`);
      }
    });

    // Pipe through our pass-through stream for better control
    streamResponse.body.pipe(passThrough).pipe(res);

    closeWhenIdle(passThrough, res, XTREAM_IDLE_MS, () => {
      logger.warn(`Stream idle for channel ${channelId}: no data for ${XTREAM_IDLE_MS / 1000}s, closing it`);
      metricsService.trackStreamEnd(streamKey);
    });

    passThrough.on('end', () => {
      logger.info(`Stream completed successfully for channel ${channelId}`);
      metricsService.trackStreamEnd(streamKey);
    });

    passThrough.on('error', () => { /* the source error is logged above */ });

  } catch (error) {
    logger.error(`Stream proxy error: ${error.message}`, {
      error: error.message,
      stack: error.stack
    });

    if (!res.headersSent) {
      return res.status(500).json({ error: error.message });
    }
  }
}

module.exports = channelStream;
