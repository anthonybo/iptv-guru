// Circuit breaker: stop trying unstable sources. The one map of failing accounts lives here.
const logger = require('../../config/logger');

// Track source failures to implement circuit breaker pattern.
// Key is `${host}:${username}` so each provider *account* has an independent
// circuit — one flaky account on a shared host (e.g. two separate
// username/password pairs on lordstreams.live) does not take out the other
// accounts that still have concurrency headroom.
const sourceFailures = new Map(); // `${host}:${username}` -> { failures, lastFailure, circuitOpen }

function getCircuitKey(sourceUrl, username) {
    try {
        const host = new URL(sourceUrl).host;
        return `${host}:${username || ''}`;
    } catch {
        return null;
    }
}
const CIRCUIT_BREAKER_CONFIG = {
    failureThreshold: 3,       // Open circuit after 3 failures
    resetTimeout: 30000,       // Try again after 30 seconds
    halfOpenRequests: 1,       // Allow 1 test request when half-open
};

/**
 * Check circuit breaker for a source URL
 * Returns { open: boolean, reason?: string }
 */
function checkCircuitBreaker(sourceUrl, username) {
    const key = getCircuitKey(sourceUrl, username);
    if (!key) {
        return { open: false }; // Can't parse URL, let it through
    }

    const circuit = sourceFailures.get(key);
    if (!circuit) {
        return { open: false };
    }

    const now = Date.now();
    const timeSinceLastFailure = now - circuit.lastFailure;

    // If circuit is open and timeout hasn't passed, reject
    if (circuit.circuitOpen && timeSinceLastFailure < CIRCUIT_BREAKER_CONFIG.resetTimeout) {
        const remainingMs = CIRCUIT_BREAKER_CONFIG.resetTimeout - timeSinceLastFailure;
        return {
            open: true,
            reason: `Circuit open for ${key} (${Math.ceil(remainingMs/1000)}s until retry)`,
            remainingMs
        };
    }

    // If timeout passed, move to half-open state
    if (circuit.circuitOpen && timeSinceLastFailure >= CIRCUIT_BREAKER_CONFIG.resetTimeout) {
        circuit.circuitOpen = false;
        circuit.halfOpen = true;
        circuit.halfOpenRequests = 0;
        logger.info(`[CIRCUIT] Half-open for ${key}, allowing test request`);
    }

    return { open: false, halfOpen: circuit.halfOpen };
}

/**
 * Record a source failure for circuit breaker
 */
function recordSourceFailure(sourceUrl, username, error) {
    const key = getCircuitKey(sourceUrl, username);
    if (!key) return;

    const circuit = sourceFailures.get(key) || {
        failures: 0,
        lastFailure: 0,
        circuitOpen: false,
        halfOpen: false,
        host: new URL(sourceUrl).host,
        username: username || null
    };

    circuit.failures++;
    circuit.lastFailure = Date.now();

    // If in half-open state and failed, reopen circuit
    if (circuit.halfOpen) {
        circuit.circuitOpen = true;
        circuit.halfOpen = false;
        logger.warn(`[CIRCUIT] Re-opening circuit for ${key} after half-open failure`);
    }
    // If failures exceed threshold, open circuit
    else if (circuit.failures >= CIRCUIT_BREAKER_CONFIG.failureThreshold) {
        circuit.circuitOpen = true;
        logger.warn(`[CIRCUIT] Opening circuit for ${key} after ${circuit.failures} failures`);
    }

    sourceFailures.set(key, circuit);
}

/**
 * Record a source success for circuit breaker
 */
function recordSourceSuccess(sourceUrl, username) {
    const key = getCircuitKey(sourceUrl, username);
    if (!key) return;

    const circuit = sourceFailures.get(key);
    if (circuit) {
        // Reset circuit on success
        circuit.failures = 0;
        circuit.circuitOpen = false;
        circuit.halfOpen = false;
        logger.info(`[CIRCUIT] Reset circuit for ${key} after success`);
    }
}

// Clean up stale circuit breaker entries every 5 minutes
setInterval(() => {
    const now = Date.now();
    for (const [key, circuit] of sourceFailures.entries()) {
        // Remove entries that haven't had failures in 10 minutes
        if (now - circuit.lastFailure > 10 * 60 * 1000) {
            sourceFailures.delete(key);
        }
    }
}, 5 * 60 * 1000);

/** Every account's circuit, for /diagnostics. */
function circuitStatus(now) {
    const list = [];
    for (const [key, circuit] of sourceFailures.entries()) {
        list.push({
            host: circuit.host,
            username: circuit.username,
            key,
            failures: circuit.failures,
            lastFailure: circuit.lastFailure,
            lastFailureAgeMs: now - circuit.lastFailure,
            circuitOpen: circuit.circuitOpen,
            halfOpen: circuit.halfOpen || false,
            resetIn: circuit.circuitOpen ? Math.max(0, CIRCUIT_BREAKER_CONFIG.resetTimeout - (now - circuit.lastFailure)) : 0
        });
    }
    return list;
}

module.exports = { checkCircuitBreaker, recordSourceFailure, recordSourceSuccess, circuitStatus, CIRCUIT_BREAKER_CONFIG };
