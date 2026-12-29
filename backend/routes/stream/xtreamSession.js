// GET /xtream/:sessionId/:type/:id
const fetch = require('node-fetch');
const { PassThrough } = require('stream');
const { getSession } = require('../../utils/storageUtils');
const logger = require('../../config/logger');
const { fetchForPlayer } = require('./upstream');
const metricsService = require('../../services/metricsService');
const { httpAgent, httpsAgent } = require('./agents');

/**
 * GET /xtream/:sessionId/:type/:id
 * Special handler for Xtream format URLs
 */
async function streamXtreamSession(req, res) {
    try {
        const { sessionId, type, id } = req.params;
        const format = req.query.format || 'ts';
        
        logger.info(`Xtream stream request for session ${sessionId}, type ${type}, id ${id}`);
        
        // Get session data with Xtream credentials
        const session = getSession(sessionId);
        if (!session || !session.xtreamUsername || !session.xtreamPassword || !session.xtreamServer) {
            return res.status(404).json({ error: 'Session not found or no Xtream credentials' });
        }
        
        const { xtreamUsername, xtreamPassword, xtreamServer } = session;
        
        // Construct the Xtream URL
        const xtreamUrl = `${xtreamServer}/live/${xtreamUsername}/${xtreamPassword}/${id}.${format}`;
        
        logger.info(`Proxying Xtream stream: ${xtreamUrl}`);
        
        // Option 1: Simple redirect
        if (req.query.redirect === 'true') {
            return res.redirect(xtreamUrl);
        }
        
        // Option 2: Proxy the stream
        try {
            // Set streaming headers
            res.setHeader('Content-Type', format === 'ts' ? 'video/mp2t' : 'video/mp4');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Access-Control-Allow-Origin', '*');
            
            // Fetch and pipe the stream
            const streamResponse = await fetchForPlayer(xtreamUrl, {
                method: 'GET',
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/96.0.4664.110 Safari/537.36'
                },
                agent: xtreamUrl.startsWith('https') ? httpsAgent : httpAgent
            }, res);
            
            if (!streamResponse.ok) {
                logger.error(`Failed to fetch Xtream stream: ${streamResponse.status} ${streamResponse.statusText}`);
                return res.status(502).json({ 
                    error: 'Failed to fetch stream from Xtream source',
                    status: streamResponse.status,
                    message: streamResponse.statusText
                });
            }
            
            // Track stream start for metrics
            const streamKey = `xtream_${sessionId}_${id}_${Date.now()}`;
            const passThrough = new PassThrough();

            metricsService.trackStreamStart(streamKey, {
                channel: `Xtream Channel ${id}`,
                channelId: id,
                source: xtreamServer,
                sourceId: null,
                user: null,
                userId: null,
                ip: req.ip || req.connection.remoteAddress,
                type: 'xtream'
            });

            // Track bandwidth as data flows - batch updates to reduce overhead
            let pendingBytesXtream = 0;
            let lastBandwidthUpdateXtream = Date.now();
            const BANDWIDTH_UPDATE_INTERVAL_XTREAM = 1000;

            passThrough.on('data', (chunk) => {
                pendingBytesXtream += chunk.length;
                const now = Date.now();
                if (now - lastBandwidthUpdateXtream >= BANDWIDTH_UPDATE_INTERVAL_XTREAM) {
                    metricsService.trackBandwidth(streamKey, pendingBytesXtream, 0);
                    pendingBytesXtream = 0;
                    lastBandwidthUpdateXtream = now;
                }
            });

            // Hanging up on the provider ends its body with an error.
            streamResponse.body.on('error', (err) => {
                logger.debug(`Xtream source stream ended: ${err.message}`);
                passThrough.destroy();
                res.destroy();
            });

            // Pipe through passThrough to track bandwidth
            streamResponse.body.pipe(passThrough).pipe(res);

            // Track stream end
            passThrough.on('end', () => {
                metricsService.trackStreamEnd(streamKey);
            });

            passThrough.on('error', (err) => {
                logger.error(`Xtream passThrough error: ${err.message}`);
                metricsService.trackStreamEnd(streamKey);
            });

            // Handle client disconnect
            req.on('close', () => {
                try {
                    metricsService.trackStreamEnd(streamKey);
                    streamResponse.body.destroy();
                    passThrough.destroy();
                    logger.info(`Xtream stream closed for id ${id}`);
                } catch (err) {
                    logger.error(`Error closing Xtream stream: ${err.message}`);
                }
            });
            
        } catch (streamError) {
            logger.error(`Error streaming Xtream content: ${streamError.message}`, {
                error: streamError.message,
                stack: streamError.stack
            });
            
            if (!res.headersSent) {
                return res.status(500).json({ 
                    error: 'Error streaming Xtream content',
                    message: streamError.message
                });
            }
        }
        
    } catch (error) {
        logger.error(`Xtream stream error: ${error.message}`, {
            error: error.message,
            stack: error.stack
        });
        
        if (!res.headersSent) {
            return res.status(500).json({ error: error.message });
        }
    }
}

module.exports = streamXtreamSession;
