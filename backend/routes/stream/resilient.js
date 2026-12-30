// GET /resilient/:sessionId/:channelId
const fetch = require('node-fetch');
const logger = require('../../config/logger');
const iptvDatabaseService = require('../../services/iptvDatabase');
const { findAccount } = require('../../services/channelAccount');
const { httpAgent, httpsAgent } = require('./agents');
const { checkStreamThrottle } = require('./throttle');
const { checkCircuitBreaker } = require('./circuitBreaker');
const { abortExistingStream } = require('./activeStreams');
const { createFfmpegStreamConnection } = require('./ffmpegStream');

/**
 * GET /resilient/:sessionId/:channelId
 * Resilient stream proxy with automatic retry/reconnect at the backend level
 * This endpoint handles stream failures transparently - the frontend player
 * doesn't need to implement any recovery logic.
 */
async function streamResilient(req, res) {
    try {
        const { sessionId, channelId } = req.params;
        const format = req.query.format || 'ts';
        const sourceId = req.query.source_id ? parseInt(req.query.source_id) : null;
        const userId = req.user?.id;

        // Check throttling to prevent rapid reconnection storms
        const throttleCheck = checkStreamThrottle(channelId, userId);
        if (throttleCheck.throttled) {
            logger.warn(`[RESILIENT THROTTLE] Rejecting stream request for ${channelId}: ${throttleCheck.reason}`);
            return res.status(429).json({
                error: 'Too many requests',
                details: throttleCheck.reason,
                retryAfter: Math.ceil((throttleCheck.remainingMs || 5000) / 1000)
            });
        }

        // Ends a plain live stream of this channel. Resilient ones are not tracked there on purpose:
        // the same channel can play on two screens at once.
        abortExistingStream(channelId, userId);

        logger.info(`[RESILIENT] Stream request for session ${sessionId}, channel ${channelId}, sourceId ${sourceId}`);

        // Fetch channel from database (reuse existing logic)
        const db = await iptvDatabaseService.connect();
        const account = sourceId || await findAccount({ channelId, sessionId, userId });
        const channelRow = account && await new Promise((resolve, reject) => {
            db.get(`
                SELECT
                    c.channel_id as id,
                    c.name,
                    c.stream_url as url,
                    c.logo_url as logo,
                    c.group_title,
                    c.tvg_id,
                    c.source_type,
                    c.source_username,
                    c.source_password,
                    c.source_url,
                    c.source_mac
                FROM iptv_channels c
                JOIN iptv_sources s ON c.source_id = s.id
                WHERE c.channel_id = ?
                AND s.id = ?
                AND (s.session_id = ? OR s.user_id = ?)
            `, [channelId, account, sessionId, userId], (err, row) => {
                if (err) reject(err);
                else resolve(row);
            });
        });

        if (!channelRow) {
            logger.error(`[RESILIENT] Channel not found: ${channelId}`);
            return res.status(404).json({ error: 'Channel not found' });
        }

        if (!channelRow.url) {
            logger.error(`[RESILIENT] No stream URL for channel ${channelId}`);
            return res.status(400).json({ error: 'No stream URL for this channel' });
        }

        const channel = {
            id: channelRow.id,
            name: channelRow.name,
            url: channelRow.url,
            groupTitle: channelRow.group_title,
            source_type: channelRow.source_type,
            source_mac: channelRow.source_mac,
            // Needed by the circuit breaker so accounts on the same host
            // (e.g. two different usernames on lordstreams.live) get
            // independent circuits.
            source_username: channelRow.source_username,
            source_id: account,
        };

        // Handle Stalker portal URLs - request fresh link
        let streamUrl = channel.url;
        if (channel.url.includes('portal.php') && channel.url.includes('action=create_link')) {
            try {
                logger.info(`[RESILIENT] Requesting fresh Stalker link for channel ${channelId}...`);

                const createLinkResponse = await fetch(channel.url, {
                    method: 'GET',
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3',
                        'X-User-Agent': 'Model: MAG250; Link: WiFi',
                        'Cookie': `mac=${channel.source_mac || '00:1A:79:00:00:00'}; stb_lang=en; timezone=America/New_York`
                    },
                    timeout: 10000,
                    agent: channel.url.startsWith('https') ? httpsAgent : httpAgent
                });

                if (createLinkResponse.ok) {
                    const linkData = await createLinkResponse.json();
                    if (linkData && linkData.js && linkData.js.cmd) {
                        const freshCmd = linkData.js.cmd;
                        const match = freshCmd.match(/ffmpeg\s+(.+)/);
                        if (match && match[1]) {
                            let freshUrl = match[1];
                            logger.info(`[RESILIENT] Got fresh Stalker URL: ${freshUrl.substring(0, 80)}...`);

                            // Extract stream ID from ORIGINAL cmd parameter in channel.url
                            // Some Stalker portals return empty stream parameter in create_link response
                            const originalCmdMatch = channel.url.match(/cmd=([^&]+)/);
                            if (originalCmdMatch) {
                                const originalCmd = decodeURIComponent(originalCmdMatch[1]);
                                const originalStreamMatch = originalCmd.match(/stream=([^&]+)/);
                                const originalStreamId = originalStreamMatch ? originalStreamMatch[1] : null;

                                if (originalStreamId) {
                                    // Check if fresh URL has empty stream parameter
                                    if (freshUrl.includes('stream=&') || freshUrl.match(/stream=(?:&|$)/)) {
                                        logger.info(`[RESILIENT] Portal returned empty stream ID - using original: ${originalStreamId}`);
                                        freshUrl = freshUrl.replace(/stream=(&|$)/, `stream=${originalStreamId}$1`);
                                    }
                                }
                            }

                            streamUrl = freshUrl;

                            // Replace localhost if needed
                            if (streamUrl.includes('localhost')) {
                                const sourceUrl = new URL(channel.url);
                                streamUrl = streamUrl.replace(/http:\/\/localhost/g,
                                    `${sourceUrl.protocol}//${sourceUrl.host}`);
                            }

                            logger.info(`[RESILIENT] Final stream URL: ${streamUrl.substring(0, 100)}...`);
                        }
                    }
                }
            } catch (error) {
                logger.warn(`[RESILIENT] Error fetching Stalker link: ${error.message}, using original URL`);
            }
        }

        logger.info(`[RESILIENT] Streaming channel: ${channel.name} from: ${streamUrl.substring(0, 80)}...`);

        // Check circuit breaker before attempting to stream.
        // Per host+username so other accounts on the same provider host
        // stay reachable when this one is in cooldown.
        const circuitCheck = checkCircuitBreaker(streamUrl, channel.source_username);
        if (circuitCheck.open) {
            logger.warn(`[RESILIENT CIRCUIT] Rejecting stream for ${channelId}: ${circuitCheck.reason}`);
            return res.status(503).json({
                error: 'Source temporarily unavailable',
                details: circuitCheck.reason,
                retryAfter: Math.ceil((circuitCheck.remainingMs || 30000) / 1000)
            });
        }

        // Set streaming headers
        res.setHeader('Content-Type', format === 'ts' ? 'video/mp2t' : 'video/mp4');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('X-Stream-Mode', 'resilient');

        // Create unique stream key
        const streamKey = `resilient_${sessionId}_${channelId}_${Date.now()}`;

        // Use ffmpeg-backed pipeline so upstream EOF/network drops are
        // transparently recovered before they reach mpegts.js.
        createFfmpegStreamConnection(streamUrl, streamKey, channel, res, req, logger);

    } catch (error) {
        logger.error(`[RESILIENT] Stream error: ${error.message}`, {
            error: error.message,
            stack: error.stack
        });

        if (!res.headersSent) {
            return res.status(500).json({ error: error.message });
        }
    }
}

module.exports = streamResilient;
