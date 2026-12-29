const fetch = require('node-fetch');
const logger = require('../../config/logger');
const { fetchForPlayer, closeWhenIdle, XTREAM_IDLE_MS } = require('../stream/upstream');
const metricsService = require('../../services/metricsService');
const { getMatchedChannelRows } = require('../../services/epgMatchService');
const { httpAgent, httpsAgent } = require('./agents');
const { validateCredentials } = require('./credentials');

/**
 * GET /api/xtream/live/:username/:password/:streamId.:extension
 * Standard XTREAM API live stream endpoint
 */
async function liveStream(req, res) {
  try {
    const { username, password, streamFile } = req.params;

    // Parse stream ID and extension from filename (e.g., "123.ts")
    const match = streamFile.match(/^(\d+)\.(ts|m3u8)$/);
    if (!match) {
      logger.error('Invalid stream file format', { streamFile });
      return res.status(400).json({ error: 'Invalid stream format' });
    }

    const streamId = parseInt(match[1]);
    const extension = match[2];

    const credential = await validateCredentials(username, password);

    if (!credential) {
      logger.error('Invalid credentials for XTREAM live stream', { username });
      return res.status(403).json({ error: 'Invalid credentials' });
    }

    logger.info(`XTREAM live stream request for stream ID ${streamId} with username ${username}`);

    // stream_id is a position in the playlist (getMatchedChannelRows order)
    const channels = (await getMatchedChannelRows(credential.user_id)).map((ch) => ({
      iptv_channel_id: ch.iptv_channel_id,
      name: ch.name,
      logo: ch.logo_url,
      url: ch.stream_url,
      source_username: ch.source_username,
      source_password: ch.source_password,
      source_mac: ch.source_mac,
      source_type: ch.source_type
    }));

    // Stream IDs are 1-indexed, array is 0-indexed
    const channel = channels[streamId - 1];

    if (!channel) {
      logger.error(`Channel not found for stream ID: ${streamId}`);
      return res.status(404).json({ error: 'Channel not found' });
    }

    if (!channel.url) {
      logger.error(`No stream URL for channel ${channel.iptv_channel_id}`);
      return res.status(400).json({ error: 'No stream URL for this channel' });
    }

    logger.info(`Proxying XTREAM live stream for channel: ${channel.name}`);

    // Handle Stalker portal URLs - request FRESH link from portal
    let streamUrl = channel.url;
    if (channel.url.includes('portal.php') && channel.url.includes('action=create_link')) {
      try {
        logger.debug(`Requesting fresh Stalker link from portal`);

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

          if (linkData && linkData.js && linkData.js.cmd) {
            const freshCmd = linkData.js.cmd;
            const match = freshCmd.match(/ffmpeg\s+(.+)/);
            if (match && match[1]) {
              let freshUrl = match[1];
              logger.debug(`Got fresh Stalker stream URL`);

              // Extract play_token from fresh URL
              const freshTokenMatch = freshUrl.match(/play_token=([^&]+)/);
              const freshToken = freshTokenMatch ? freshTokenMatch[1] : null;

              // Extract stream ID from ORIGINAL cmd parameter in channel.url
              // Some Stalker portals return empty stream parameter in create_link response
              const originalCmdMatch = channel.url.match(/cmd=([^&]+)/);
              if (originalCmdMatch && freshToken) {
                const originalCmd = decodeURIComponent(originalCmdMatch[1]);
                const originalStreamMatch = originalCmd.match(/stream=([^&]+)/);
                const originalStreamId = originalStreamMatch ? originalStreamMatch[1] : null;

                if (originalStreamId) {
                  // Check if fresh URL has empty stream parameter
                  if (freshUrl.includes('stream=&') || freshUrl.match(/stream=(?:&|$)/)) {
                    logger.debug(`Portal returned empty stream ID - using original stream ID`);
                    freshUrl = freshUrl.replace(/stream=(&|$)/, `stream=${originalStreamId}$1`);
                  }
                }
              }

              streamUrl = freshUrl;
            }
          }
        } else {
          logger.warn(`Failed to get fresh link: ${createLinkResponse.status}`);
          // Fall back to parsing stored URL
          const url = new URL(channel.url);
          const cmd = url.searchParams.get('cmd');
          if (cmd) {
            const match = cmd.match(/ffmpeg\s+(.+)/);
            if (match && match[1]) {
              streamUrl = match[1];
              logger.debug(`Using stored Stalker stream URL`);
            }
          }
        }

        // Replace localhost with actual server address if needed
        if (streamUrl.includes('localhost')) {
          const sourceUrl = new URL(channel.url);
          const serverAddress = `${sourceUrl.protocol}//${sourceUrl.host}`;
          streamUrl = streamUrl.replace(/http:\/\/localhost/g, serverAddress);
          logger.debug(`Replaced localhost with server address`);
        }
      } catch (error) {
        logger.error(`Error getting fresh Stalker link: ${error.message}`);
      }
    }

    // Set streaming headers
    res.setHeader('Content-Type', extension === 'ts' ? 'video/mp2t' : 'application/vnd.apple.mpegurl');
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
    const streamKey = `xtream_api_${username}_${streamId}_${Date.now()}`;
    metricsService.trackStreamStart(streamKey, {
      channel: channel.name,
      channelId: streamId,
      source: channel.source_name || channel.source_type || 'XTREAM',
      sourceId: channel.source_id,
      user: username,
      userId: credential?.user_id,
      ip: req.ip || req.connection.remoteAddress,
      type: 'xtream_api'
    });

    // Track bandwidth as data flows
    passThrough.on('data', (chunk) => {
      metricsService.trackBandwidth(streamKey, chunk.length, 0);
    });

    // Handle errors on the source stream
    streamResponse.body.on('error', (err) => {
      logger.error(`Source stream error for stream ID ${streamId}: ${err.message}`);
      metricsService.trackStreamEnd(streamKey);
      passThrough.destroy(err);
    });

    // Handle errors on the response stream
    res.on('error', (err) => {
      logger.error(`Response stream error for stream ID ${streamId}: ${err.message}`);
      metricsService.trackStreamEnd(streamKey);
      streamResponse.body.destroy();
      passThrough.destroy();
    });

    // Handle client disconnect
    req.on('close', () => {
      try {
        logger.debug(`Stream closed for stream ID ${streamId}`);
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
      logger.warn(`Stream idle for stream ID ${streamId}: no data for ${XTREAM_IDLE_MS / 1000}s, closing it`);
      metricsService.trackStreamEnd(streamKey);
    });

    passThrough.on('end', () => {
      logger.debug(`Stream completed successfully for stream ID ${streamId}`);
      metricsService.trackStreamEnd(streamKey);
    });

    passThrough.on('error', () => { /* the source error is logged above */ });

  } catch (error) {
    logger.error(`XTREAM live stream error: ${error.message}`, {
      error: error.message,
      stack: error.stack
    });

    if (!res.headersSent) {
      return res.status(500).json({ error: error.message });
    }
  }
}

module.exports = liveStream;
