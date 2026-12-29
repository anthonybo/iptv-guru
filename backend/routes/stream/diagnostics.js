// GET /resilient/status and GET /diagnostics
const { throttleConfig, throttleStatus } = require('./throttle');
const { circuitStatus, CIRCUIT_BREAKER_CONFIG } = require('./circuitBreaker');
const { activeStreamStatus } = require('./activeStreams');
const { resilientSummary, resilientStatus, RESILIENT_CONFIG } = require('./resilientStreams');

/**
 * GET /resilient/status
 * Get status of all active resilient streams (for monitoring)
 */
function getResilientStatus(req, res) {
    const streams = resilientSummary();
    res.json({
        activeStreams: streams.length,
        streams,
        config: RESILIENT_CONFIG,
    });
}

/**
 * GET /diagnostics
 * Get diagnostics for throttling, circuit breakers, and active streams
 */
function getDiagnostics(req, res) {
    const now = Date.now();
    const activeStreams = activeStreamStatus(now);
    const resilientStreams = resilientStatus(now);

    res.json({
        timestamp: now,
        throttling: {
            config: throttleConfig(),
            channels: throttleStatus(now)
        },
        circuitBreaker: {
            config: CIRCUIT_BREAKER_CONFIG,
            sources: circuitStatus(now)
        },
        activeStreams: {
            count: activeStreams.length,
            streams: activeStreams
        },
        resilientStreams: {
            config: RESILIENT_CONFIG,
            count: resilientStreams.length,
            streams: resilientStreams
        }
    });
}

module.exports = { getResilientStatus, getDiagnostics };
