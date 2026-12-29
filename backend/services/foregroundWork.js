/**
 * The user's own work comes first (2026-11-25). When they start something that
 * talks to providers (Bulk Add's account check, adding accounts, Test streams,
 * a refresh), background stream testing (accountSweep, the Top accounts
 * verifier) stops at once: its in-flight check is aborted, and nothing new
 * starts until QUIET_MS after the last such request.
 *
 * config/server/routes.js marks the requests; background jobs
 * ask yielding() before each account and pass backgroundSignal() to the check.
 */
const processEvents = require('./processEvents');

const QUIET_MS = Number(process.env.FOREGROUND_QUIET_MS) || 2 * 60 * 1000;

let lastAt = 0;
let controller = new AbortController();

/** The user started something: stop background tests now, in the jobs process too. */
function touch() {
    processEvents.emit('foreground');
}

processEvents.on('foreground', () => {
    lastAt = Date.now();
    if (!controller.signal.aborted) controller.abort();
});

/** True while the user's work is going or ended less than QUIET_MS ago. */
function yielding(now = Date.now()) {
    return now - lastAt < QUIET_MS;
}

/** Signal for one background check: aborts when the user starts something. */
function backgroundSignal() {
    if (controller.signal.aborted) controller = new AbortController();
    return controller.signal;
}

/** Express middleware for the routes that count as the user's own work. */
function middleware(req, _res, next) {
    touch();
    next();
}

module.exports = { touch, yielding, backgroundSignal, middleware, QUIET_MS };
