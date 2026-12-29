// The running /resilient streams, for monitoring. The one map of them lives here.

// Store active resilient stream connections for monitoring
const resilientStreams = new Map();

// Configuration for resilient streaming
const RESILIENT_CONFIG = {
    maxRetries: 3,              // Reduced from 5 - fail faster, let frontend decide
    initialRetryDelay: 1000,    // Start with 1 second delay
    maxRetryDelay: 4000,        // Reduced from 8s - don't wait too long
    backoffMultiplier: 1.5,     // Exponential backoff multiplier
    connectionTimeout: 10000,   // Reduced from 15s - fail faster
    healthCheckInterval: 15000, // Increased from 10s - less overhead
    staleDataThreshold: 20000,  // Reduced from 30s - detect stale streams faster
    maxStreamDuration: 4 * 60 * 60 * 1000, // 4 hour max stream duration
};

function trackResilientStream(streamKey, info) {
    resilientStreams.set(streamKey, info);
}

function untrackResilientStream(streamKey) {
    resilientStreams.delete(streamKey);
}

/** The running streams as /resilient/status lists them. */
function resilientSummary() {
    const streams = [];
    for (const [key, data] of resilientStreams.entries()) {
        streams.push({
            key,
            channel: data.channel,
            startTime: data.startTime,
            duration: Date.now() - data.startTime,
            retryCount: data.state?.retryCount || 0,
            bytesStreamed: data.state?.totalBytesStreamed || 0,
        });
    }
    return streams;
}

/** The running streams as /diagnostics lists them. */
function resilientStatus(now) {
    const list = [];
    for (const [key, data] of resilientStreams.entries()) {
        list.push({
            key,
            channel: data.channel,
            startTime: data.startTime,
            durationMs: now - data.startTime,
            retryCount: data.state?.retryCount || 0,
            bytesStreamed: data.state?.totalBytesStreamed || 0,
            lastDataTimeAgeMs: data.state?.lastDataTime ? now - data.state.lastDataTime : null
        });
    }
    return list;
}

module.exports = { trackResilientStream, untrackResilientStream, resilientSummary, resilientStatus, RESILIENT_CONFIG };
