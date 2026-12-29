// A fresh play link from a Stalker portal, for the live route.
const fetch = require('node-fetch');
const logger = require('../../config/logger');
const iptvDatabaseService = require('../../services/iptvDatabase');
const { httpAgent, httpsAgent } = require('./agents');

/** The URL to play: a fresh link for a Stalker channel, the stored one for everything else. */
async function liveStreamUrl({ channel, normalizedChannelId, userId }) {
    // Handle Stalker portal URLs - request FRESH link from portal
    let streamUrl = channel.url;
    if (channel.url.includes('portal.php') && channel.url.includes('action=create_link')) {
        try {
            logger.debug(`[STREAM] Requesting fresh Stalker link from portal for channel ${normalizedChannelId}...`);

            // Query database to get source information including MAC address
            const db = await iptvDatabaseService.connect();
            const channelWithSource = await new Promise((resolve, reject) => {
                // Extract the actual channel ID from normalized ID (remove 'channel_' prefix if present)
                const dbChannelId = normalizedChannelId.replace(/^channel_/, '');

                db.get(`
                    SELECT
                        c.channel_id,
                        c.name,
                        c.stream_url as url,
                        s.mac_address as source_mac,
                        s.username as source_username,
                        s.password as source_password
                    FROM iptv_channels c
                    JOIN iptv_sources s ON c.source_id = s.id
                    WHERE c.channel_id = ? ${userId ? 'AND s.user_id = ?' : ''}
                `, userId ? [dbChannelId, userId] : [dbChannelId], (err, row) => {
                    if (err) reject(err);
                    else resolve(row);
                });
            });

            if (!channelWithSource) {
                logger.warn(`[STREAM] Could not find channel ${normalizedChannelId} in database with source info`);
            } else {
                // Make request to create_link to get fresh token
                const createLinkResponse = await fetch(channel.url, {
                    method: 'GET',
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3',
                        'X-User-Agent': 'Model: MAG250; Link: WiFi',
                        'Cookie': `mac=${channelWithSource.source_mac || '00:1A:79:00:00:00'}; stb_lang=en; timezone=America/New_York`
                    },
                    timeout: 10000,
                    agent: channel.url.startsWith('https') ? httpsAgent : httpAgent
                });

                if (createLinkResponse.ok) {
                    const linkData = await createLinkResponse.json();
                    logger.debug(`[STREAM] create_link response has js: ${!!linkData?.js}, has cmd: ${!!linkData?.js?.cmd}`);

                    if (linkData && linkData.js && linkData.js.cmd) {
                        const freshCmd = linkData.js.cmd;
                        const match = freshCmd.match(/ffmpeg\s+(.+)/);
                        if (match && match[1]) {
                            let freshUrl = match[1];
                            logger.debug(`[STREAM] Got fresh Stalker stream URL`);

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
                                        logger.debug(`[STREAM] Portal returned empty stream ID - using original stream ID`);
                                        freshUrl = freshUrl.replace(/stream=(&|$)/, `stream=${originalStreamId}$1`);
                                    }
                                }
                            }

                            streamUrl = freshUrl;

                            // Replace localhost with actual server address if present
                            if (streamUrl.includes('localhost')) {
                                const sourceUrl = new URL(channel.url);
                                const serverAddress = `${sourceUrl.protocol}//${sourceUrl.host}`;
                                streamUrl = streamUrl.replace(/http:\/\/localhost/g, serverAddress);
                                logger.debug(`[STREAM] Replaced localhost with server address`);
                            }
                        } else {
                            logger.warn(`[STREAM] Could not extract stream URL from create_link cmd`);
                        }
                    } else {
                        logger.warn(`[STREAM] Invalid create_link response structure`);
                    }
                } else {
                    logger.error(`[STREAM] create_link request failed: ${createLinkResponse.status} ${createLinkResponse.statusText}`);
                }
            }
        } catch (error) {
            logger.error(`[STREAM] Error fetching fresh Stalker link: ${error.message}`);
            // Fall back to using the URL as-is
        }
    }

    return streamUrl;
}

module.exports = { liveStreamUrl };
