// GET /:sessionId/:channelId
const fetch = require('node-fetch');
const { PassThrough } = require('stream');
const logger = require('../../config/logger');
const metricsService = require('../../services/metricsService');
const { httpAgent, httpsAgent } = require('./agents');
const { checkStreamThrottle } = require('./throttle');
const { checkCircuitBreaker, recordSourceFailure, recordSourceSuccess } = require('./circuitBreaker');
const { closeWhenIdle, LIVE_IDLE_MS } = require('./upstream');
const { abortExistingStream, trackActiveStream, untrackActiveStream } = require('./activeStreams');
const { loadChannels, matchChannel } = require('./findChannel');
const { liveStreamUrl } = require('./stalkerLink');

/**
 * GET /:sessionId/:channelId
 * Stream a channel by redirecting to the appropriate URL
 * Supports both direct streaming and format conversion
 */
async function streamLive(req, res) {
    try {
        const { sessionId, channelId } = req.params;
        const format = req.query.format || 'ts'; // Default to ts format
        const sourceId = req.query.source_id ? parseInt(req.query.source_id) : null; // Get source_id if provided
        const userId = req.user?.id; // Get user ID if authenticated

        // Check throttling to prevent rapid reconnection storms
        const throttleCheck = checkStreamThrottle(channelId, userId);
        if (throttleCheck.throttled) {
            logger.warn(`[THROTTLE] Rejecting stream request for ${channelId}: ${throttleCheck.reason}`);
            return res.status(429).json({
                error: 'Too many requests',
                details: throttleCheck.reason,
                retryAfter: Math.ceil((throttleCheck.remainingMs || 5000) / 1000)
            });
        }

        // Abort any existing stream for this user/channel to prevent duplicates
        abortExistingStream(channelId, userId);

        logger.info(`Stream request for session ${sessionId}, channel ${channelId}, format ${format}, userId ${userId || 'none'}, sourceId ${sourceId || 'all'}`);

        const channels = await loadChannels({ sessionId, channelId, sourceId, userId }, res);
        if (!channels) return;

        const { channel, normalizedChannelId } = matchChannel(channels, channelId);

        if (!channel) {
            logger.error(`Channel not found: ${channelId} in session ${sessionId}. Tried ID and tvgId lookups.`);
            return res.status(404).json({
                error: 'Channel not found',
                details: `Could not find channel with ID "${channelId}" in session. Make sure the channel is loaded.`
            });
        }
        
        if (!channel.url) {
            logger.error(`No stream URL for channel ${channelId}`);
            return res.status(400).json({ error: 'No stream URL for this channel' });
        }
        
        logger.info(`Streaming channel: ${channel.name} (${normalizedChannelId})`);

        // For HEAD requests, skip expensive Stalker token fetching - just check if channel exists
        if (req.method === 'HEAD') {
            logger.debug(`[HEAD] Channel exists in database, returning 200`);
            return res.status(200).end();
        }

        const streamUrl = await liveStreamUrl({ channel, normalizedChannelId, userId });

        // Option 1: Simple redirect to the original URL
        if (req.query.redirect === 'true') {
            return res.redirect(streamUrl);
        }
        
        // Option 2: Proxy the stream with potential format conversion
        // Stream video using pipe (more efficient for large data)
        let controller;
        try {
            // Check circuit breaker before attempting to connect.
            // Keyed per host+username so other accounts on the same host
            // aren't blocked by this one's recent failures.
            const circuitCheck = checkCircuitBreaker(streamUrl, channel.source_username);
            if (circuitCheck.open) {
                logger.warn(`[CIRCUIT] Rejecting stream for ${channelId}: ${circuitCheck.reason}`);
                return res.status(503).json({
                    error: 'Source temporarily unavailable',
                    details: circuitCheck.reason,
                    retryAfter: Math.ceil((circuitCheck.remainingMs || 30000) / 1000)
                });
            }

            // Set appropriate headers for streaming
            res.setHeader('Content-Type', format === 'ts' ? 'video/mp2t' : 'video/mp4');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Access-Control-Allow-Origin', '*');

            // Fetch and pipe the stream with proper timeout using AbortController
            controller = new AbortController();
            // Also when the viewer leaves while the provider is still answering: destroying the body later
            // does not close that connection, and it holds the account's stream slot.
            res.on('close', () => controller.abort());
            if (res.destroyed) controller.abort();
            const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 second timeout for stream to start

            // Track this stream so we can abort it if a new request comes in for same channel
            trackActiveStream(channelId, userId, controller);

            const streamResponse = await fetch(streamUrl, {
                method: 'GET',
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/96.0.4664.110 Safari/537.36'
                },
                signal: controller.signal,
                agent: streamUrl.startsWith('https') ? httpsAgent : httpAgent
            });

            clearTimeout(timeoutId);

            if (!streamResponse.ok) {
                logger.error(`Failed to fetch stream: ${streamResponse.status} ${streamResponse.statusText}`);
                recordSourceFailure(streamUrl, channel.source_username, new Error(`HTTP ${streamResponse.status}`));
                untrackActiveStream(channelId, userId, controller);
                return res.status(502).json({
                    error: 'Failed to fetch stream from source',
                    status: streamResponse.status,
                    message: streamResponse.statusText
                });
            }

            // Stream connected successfully - record success for circuit breaker
            recordSourceSuccess(streamUrl, channel.source_username);
            
            // Create a pass-through stream for better error handling
            const passThrough = new PassThrough();

            // Track stream start for metrics
            const streamKey = `${sessionId}_${channelId}_${Date.now()}`;
            metricsService.trackStreamStart(streamKey, {
                channel: channel.name,
                channelId: channelId,
                source: channel.groupTitle || 'Unknown',
                sourceId: sourceId,
                user: req.user?.username || req.user?.email,
                userId: userId,
                ip: req.ip || req.connection.remoteAddress,
                type: 'stream'
            });

            // Track bandwidth as data flows - batch updates to reduce overhead
            let pendingBytes = 0;
            let lastBandwidthUpdate = Date.now();
            const BANDWIDTH_UPDATE_INTERVAL = 1000; // Update metrics at most once per second

            passThrough.on('data', (chunk) => {
                pendingBytes += chunk.length;
                const now = Date.now();
                // Only call trackBandwidth once per second to reduce CPU overhead
                if (now - lastBandwidthUpdate >= BANDWIDTH_UPDATE_INTERVAL) {
                    metricsService.trackBandwidth(streamKey, pendingBytes, 0);
                    pendingBytes = 0;
                    lastBandwidthUpdate = now;
                }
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

            // Handle client disconnect - clean up everything immediately
            req.on('close', () => {
                try {
                    logger.info(`Stream closed for channel ${channelId}`);
                    metricsService.trackStreamEnd(streamKey);
                    untrackActiveStream(channelId, userId, controller);
                    // Abort the fetch if still pending
                    controller.abort();
                    streamResponse.body.destroy();
                    passThrough.destroy();
                } catch (err) {
                    logger.error(`Error closing stream: ${err.message}`);
                }
            });

            // Pipe through our pass-through stream for better control
            streamResponse.body.pipe(passThrough).pipe(res);

            closeWhenIdle(passThrough, res, LIVE_IDLE_MS, () => {
                logger.warn(`Stream idle for channel ${channelId}: no data for ${LIVE_IDLE_MS / 1000}s, closing it`);
                metricsService.trackStreamEnd(streamKey);
                untrackActiveStream(channelId, userId, controller);
                controller.abort();
            });

            passThrough.on('end', () => {
                logger.info(`Stream completed successfully for channel ${channelId}`);
                metricsService.trackStreamEnd(streamKey);
                untrackActiveStream(channelId, userId, controller);
            });

            passThrough.on('error', () => {
                untrackActiveStream(channelId, userId, controller);
            });
            
        } catch (streamError) {
            // Always clean up tracking on error
            untrackActiveStream(channelId, userId, controller);

            // Handle aborted requests gracefully - these are normal when clients disconnect
            // (e.g., user changes channel, closes player, or layout changes in multi-view)
            if (streamError.name === 'AbortError' || streamError.message?.includes('aborted')) {
                logger.info(`Stream request aborted for channel ${channelId} (client disconnected)`);
                // Don't send error response - client is already gone
                if (!res.headersSent) {
                    res.status(499).end(); // 499 = Client Closed Request (nginx convention)
                }
                return;
            }

            // Record failure for circuit breaker (if we have the URL)
            if (streamUrl) {
                recordSourceFailure(streamUrl, channel?.source_username, streamError);
            }

            // Handle common stream errors
            let errorMessage = 'Error streaming content';
            let statusCode = 500;

            // Adjust error message based on specific error types
            if (streamError.code === 'ENOTFOUND' || streamError.message.includes('ENOTFOUND')) {
                errorMessage = 'Stream source cannot be found (DNS resolution failed)';
                statusCode = 502;
            } else if (streamError.code === 'ETIMEDOUT' || streamError.message.includes('ETIMEDOUT')) {
                errorMessage = 'Stream source connection timed out';
                statusCode = 504;
            } else if (streamError.code === 'ECONNREFUSED' || streamError.message.includes('ECONNREFUSED')) {
                errorMessage = 'Stream source connection was refused';
                statusCode = 502;
            } else if (streamError.code === 'ECONNRESET' || streamError.message.includes('ECONNRESET')) {
                errorMessage = 'Stream source connection was reset';
                statusCode = 502;
            }

            logger.error(`${errorMessage} for channel ${channelId}: ${streamError.message}`, {
                error: streamError.message,
                stack: streamError.stack,
                channelId
            });

            // If streaming has already started, we can't send a JSON response
            if (!res.headersSent) {
                return res.status(statusCode).json({
                    error: errorMessage,
                    details: streamError.message
                });
            }
        }
        
    } catch (error) {
        logger.error(`Stream error: ${error.message}`, { 
            error: error.message,
            stack: error.stack
        });
        
        // Only send response if headers haven't been sent yet
        if (!res.headersSent) {
            return res.status(500).json({ error: error.message });
        }
    }
}

module.exports = streamLive;
