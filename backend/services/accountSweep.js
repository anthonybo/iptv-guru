/**
 * Background stream-test sweep (2026-11-25): keeps every account's stream test
 * current, so Top accounts (and anything else reading source_stream_tests)
 * knows which accounts still play without anyone pressing Test.
 *
 * Deliberately slow and non-invasive:
 * - one account at a time, every SWEEP_EVERY_MS (90 s: all ~420 accounts in
 *   about 10 hours), the longest untested first (never tested, then oldest
 *   test or try), and nothing tested or tried in the last week;
 * - never an account playing in Multi-View (a second connection can knock a
 *   tile off), and the account check itself refuses one whose connections are
 *   all in use;
 * - waits while a Top accounts verify is running for the same user, and stops
 *   at once when the user starts tests, adds or refreshes (foregroundWork);
 * - TOP_ACCOUNTS_SWEEP=0 turns it off.
 *
 * Uses the same check and recording as the Top accounts verifier: the login
 * API first, a refused login is a fail, a 429-only result is ignored.
 */
const pg = require('./postgresService');
const logger = require('../utils/logger');
const accountCheck = require('./accountCheckService');
const verifier = require('./topAccountsVerifier');
const foreground = require('./foregroundWork');
const processEvents = require('./processEvents');

const SWEEP_EVERY_MS = Number(process.env.TOP_ACCOUNTS_SWEEP_MS) || 90 * 1000;
const FRESH_FOR = '7 days';

let timer = null;
let busy = false;

// A verify runs in the main server: it says so when it starts and every 20 s until it ends.
const VERIFY_QUIET_MS = 60 * 1000;
const verifying = new Map(); // userId -> ms of its last word
let current = null; // the test going on: { userId, controller }
processEvents.on('verifying', ({ userId }) => {
    verifying.set(Number(userId), Date.now());
    if (current?.userId === Number(userId)) current.controller.abort();
});

/** The account whose test is oldest (or missing), that may be tested now. */
async function nextAccount({ userId = null } = {}) {
    const r = await pg.query(
        `SELECT s.id, s.user_id, s.type, s.url, s.username, s.password, s.mac_address
           FROM iptv_sources s
           LEFT JOIN source_stream_tests t ON t.source_id = s.id
           LEFT JOIN source_sweep_tries w ON w.source_id = s.id
          WHERE COALESCE(s.is_active, true)
            AND (s.exp_date IS NULL OR s.exp_date !~ '^[0-9]+$' OR s.exp_date::bigint > extract(epoch FROM now()))
            -- GREATEST skips NULLs: the later of last test and last try, NULL only if neither.
            AND (GREATEST(t.tested_at, w.tried_at) IS NULL
                 OR GREATEST(t.tested_at, w.tried_at) < now() - interval '${FRESH_FOR}')
            AND NOT EXISTS (SELECT 1 FROM multiview_streams m WHERE m.source_id = s.id)
            AND ($1::int IS NULL OR s.user_id = $1)
          ORDER BY GREATEST(t.tested_at, w.tried_at) ASC NULLS FIRST, s.id
          LIMIT 1`,
        [userId]
    );
    return r.rows[0] || null;
}

async function tick() {
    if (busy || foreground.yielding()) return; // the user's own tests, adds and refreshes come first
    busy = true;
    try {
        const a = await nextAccount();
        if (!a) return;
        if (Date.now() - (verifying.get(Number(a.user_id)) || 0) < VERIFY_QUIET_MS) return; // the dock's verify is testing; stay out of its way
        const entry = a.type === 'stalker'
            ? { type: 'stalker', server: a.url, mac: a.mac_address }
            : { type: 'xtream', server: a.url, username: a.username, password: a.password };
        current = { userId: Number(a.user_id), controller: new AbortController() };
        const signal = AbortSignal.any([foreground.backgroundSignal(), current.controller.signal]);
        const r = await accountCheck.checkAccount(entry, signal, { part: 'stream' });
        if (signal.aborted) return; // the user started something, or opened the dock; this try didn't count
        if (/stream testing unavailable/i.test(r.streamReason || '')) {
            logger.warn(`[sweep] stopping: ${r.streamReason}`);
            stop();
            return;
        }
        const kept = await verifier._test.record(a.id, r);
        await verifier.noteTry(a.id, kept ? r.stream : `not kept: ${r.streamReason || r.stream || 'nothing learned'}`);
        logger.info(`[sweep] ${new URL(a.url).host} #${a.id}: ${r.stream}${r.streamSamples ? ` ${r.streamPasses}/${r.streamSamples}` : ''}${r.streamReason ? ` (${r.streamReason})` : ''}`);
    } catch (e) {
        logger.warn(`[sweep] ${e.message}`);
    } finally {
        busy = false;
        current = null;
    }
}

function start() {
    if (process.env.TOP_ACCOUNTS_SWEEP === '0' || timer) return;
    timer = setInterval(tick, SWEEP_EVERY_MS);
    logger.info(`[sweep] background stream tests: one account every ${Math.round(SWEEP_EVERY_MS / 1000)} s`);
}

function stop() {
    if (timer) clearInterval(timer);
    timer = null;
}

module.exports = { start, stop, tick, nextAccount };
