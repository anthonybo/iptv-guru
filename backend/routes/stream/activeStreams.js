// One stream per user and channel: a new request for the same channel ends the older one.
// The one map of running live streams lives here.
const logger = require('../../config/logger');

// Track active streams per user/channel to prevent duplicates
const activeStreams = new Map(); // `${userId}_${channelId}` -> { controller, timestamp }

/**
 * Abort existing stream for a user/channel if one exists
 */
function abortExistingStream(channelId, userId) {
    const key = `${userId || 'anon'}_${channelId}`;
    const existing = activeStreams.get(key);

    if (existing && existing.controller) {
        const streamAge = Date.now() - existing.timestamp;
        logger.info(`[STREAM] Aborting existing stream for ${channelId} (age: ${Math.ceil(streamAge/1000)}s)`);
        try {
            existing.controller.abort();
        } catch (e) {
            // Ignore abort errors
        }
        activeStreams.delete(key);
    }
}

/**
 * Track an active stream
 */
function trackActiveStream(channelId, userId, controller) {
    const key = `${userId || 'anon'}_${channelId}`;
    activeStreams.set(key, {
        controller,
        timestamp: Date.now()
    });
}

/**
 * Remove stream from tracking. A stream that was replaced ends after its replacement
 * is tracked, so only its own entry goes.
 */
function untrackActiveStream(channelId, userId, controller) {
    const key = `${userId || 'anon'}_${channelId}`;
    if (activeStreams.get(key)?.controller === controller) activeStreams.delete(key);
}

/** Every running live stream, for /diagnostics. */
function activeStreamStatus(now) {
    const list = [];
    for (const [key, data] of activeStreams.entries()) {
        list.push({
            key,
            timestamp: data.timestamp,
            ageMs: now - data.timestamp
        });
    }
    return list;
}

module.exports = { abortExistingStream, trackActiveStream, untrackActiveStream, activeStreamStatus };
