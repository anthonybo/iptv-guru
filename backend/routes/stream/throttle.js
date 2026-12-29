// Stream request throttling: prevents rapid reconnection storms. The one map of recent requests lives here.
const logger = require('../../config/logger');

// Track recent stream requests per channel to prevent connection flooding
const recentStreamRequests = new Map(); // channelId -> { timestamp, count, abortController }
const THROTTLE_WINDOW_MS = 3000;  // 3 second window
const MAX_REQUESTS_PER_WINDOW = 2; // Max 2 requests per channel in window
const COOLDOWN_AFTER_THROTTLE_MS = 5000; // 5 second cooldown if throttled

/**
 * Check if a stream request should be throttled
 * Returns { throttled: boolean, reason?: string }
 */
function checkStreamThrottle(channelId, userId) {
    const key = `${userId || 'anon'}_${channelId}`;
    const now = Date.now();
    const existing = recentStreamRequests.get(key);

    if (existing) {
        const timeSinceFirst = now - existing.firstRequestTime;

        // If we're in cooldown period, reject
        if (existing.cooldownUntil && now < existing.cooldownUntil) {
            const remainingMs = existing.cooldownUntil - now;
            return {
                throttled: true,
                reason: `Cooldown active (${Math.ceil(remainingMs/1000)}s remaining)`,
                remainingMs
            };
        }

        // If within throttle window, check count
        if (timeSinceFirst < THROTTLE_WINDOW_MS) {
            existing.count++;
            if (existing.count > MAX_REQUESTS_PER_WINDOW) {
                // Set cooldown
                existing.cooldownUntil = now + COOLDOWN_AFTER_THROTTLE_MS;
                logger.warn(`[THROTTLE] Too many requests for ${channelId} (${existing.count} in ${timeSinceFirst}ms), cooling down`);
                return {
                    throttled: true,
                    reason: `Too many requests (${existing.count} in ${Math.ceil(timeSinceFirst/1000)}s)`,
                    remainingMs: COOLDOWN_AFTER_THROTTLE_MS
                };
            }
        } else {
            // Window expired, reset
            existing.firstRequestTime = now;
            existing.count = 1;
            existing.cooldownUntil = null;
        }
    } else {
        // First request for this channel
        recentStreamRequests.set(key, {
            firstRequestTime: now,
            count: 1,
            cooldownUntil: null
        });
    }

    return { throttled: false };
}

// Clean up stale throttle entries every 30 seconds
setInterval(() => {
    const now = Date.now();
    for (const [key, data] of recentStreamRequests.entries()) {
        if (now - data.firstRequestTime > THROTTLE_WINDOW_MS * 10) {
            recentStreamRequests.delete(key);
        }
    }
}, 30000);

const throttleConfig = () => ({
    windowMs: THROTTLE_WINDOW_MS,
    maxRequestsPerWindow: MAX_REQUESTS_PER_WINDOW,
    cooldownMs: COOLDOWN_AFTER_THROTTLE_MS
});

/** Every channel's throttle state, for /diagnostics. */
function throttleStatus(now) {
    const list = [];
    for (const [key, data] of recentStreamRequests.entries()) {
        list.push({
            key,
            requestCount: data.count,
            firstRequestTime: data.firstRequestTime,
            ageMs: now - data.firstRequestTime,
            cooldownUntil: data.cooldownUntil,
            inCooldown: data.cooldownUntil ? now < data.cooldownUntil : false,
            cooldownRemainingMs: data.cooldownUntil ? Math.max(0, data.cooldownUntil - now) : 0
        });
    }
    return list;
}

module.exports = { checkStreamThrottle, throttleConfig, throttleStatus };
