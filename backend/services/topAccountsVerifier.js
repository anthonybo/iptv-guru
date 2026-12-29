/**
 * Top accounts verifier (2026-11-25): an account goes on the list only after a
 * recent stream test that played at least one channel, and nobody should have
 * to run those tests by hand. When the list is asked for, this tests, in the
 * background, whoever would make the top n but has no test from the last few
 * days, then re-ranks and repeats until the top n are all verified.
 *
 * It uses Bulk Add's account check (services/accountCheckService): the login
 * API first (a refused login is a fail without touching a stream), it refuses
 * an account whose connections are all in use, and it paces requests per host.
 * Accounts playing in Multi-View are never tested here: a second connection
 * can knock a tile off.
 */
const pg = require('./postgresService');
const logger = require('../utils/logger');
const top = require('./topAccountsService');
const accountCheck = require('./accountCheckService');
const foreground = require('./foregroundWork');
const processEvents = require('./processEvents');

const RETEST_AFTER_MS = 3 * 864e5;   // a top account's test older than this is redone
const TELL_SWEEP_MS = 20 * 1000;     // the background sweep stays away while it keeps hearing this
const RUN_EVERY_MS = 10 * 60 * 1000; // don't start another run sooner than this
const MAX_TESTS_PER_RUN = 30;
const CONCURRENT = 2;
const BUFFER = 3;                    // test a few past n, so a failure has someone to replace it

const runs = new Map(); // userId -> state

const stateOf = (userId) => runs.get(userId) || null;

/** What the dock shows: running, how far, who now. */
function status(userId) {
    const s = stateOf(userId);
    if (!s) return { running: false };
    return { running: s.running, paused: !!s.paused, done: s.done, total: s.total, current: s.current, finishedAt: s.finishedAt, tested: s.tested.length };
}

/** A login refused, the account expired, the panel gone: the test's verdict is "doesn't play". */
const DEAD = /login rejected|portal login failed|account is (?!active)/i;

/**
 * Record what a check found. Returns false for an answer that says nothing
 * about the account (connections in use, rate limited, the prober broken).
 */
async function record(sourceId, r) {
    if (r.stream === 'plays' || r.stream === 'noVideo') {
        const results = (r.streamResults || []).map((x) => ({
            channelName: x.name, category: x.category, status: x.status, error: x.error, resolution: x.resolution, responseTime: x.responseTime, uhd: !!x.uhd,
        }));
        // Every channel refused with 429: the server was rate-limiting us, not failing.
        if (r.stream === 'noVideo' && results.length && results.every((x) => /\b429\b/.test(x.error || ''))) return false;
        return top.recordStreamTest(sourceId, { results, passed: r.streamPasses, tested: r.streamSamples, origin: 'test' });
    }
    if (r.stream === 'notTested' && DEAD.test(r.streamReason || '')) {
        return top.recordStreamTest(sourceId, {
            results: [{ status: 'failed', error: r.streamReason }], passed: 0, tested: 1, origin: 'test',
        });
    }
    return false;
}

/** Remember a try, whatever came of it, so an account that taught us nothing isn't asked again at once. */
async function noteTry(sourceId, outcome) {
    await pg.query(
        `INSERT INTO source_sweep_tries (source_id, tried_at, outcome) VALUES ($1, now(), $2)
         ON CONFLICT (source_id) DO UPDATE SET tried_at = now(), outcome = EXCLUDED.outcome`,
        [sourceId, String(outcome).slice(0, 200)]
    );
}

/**
 * Bulk Add's check saved its tests without start times until 2026-12-11, so those
 * accounts showed "Start time unknown" and scored 10 points short. One test
 * here fills it in (its origin becomes 'test', so it isn't asked again).
 */
const missingStart = (a) => a.origin === 'check' && a.passed > 0 && !a.median_ms;

/** Who to test next: would-be top n (plus a few) whose test is missing, old, or lacks a start time. */
function candidates(rows, n, skip, now) {
    const ranked = top.rank(rows, { n: n + BUFFER, now }).top;
    const byId = new Map(rows.map((a) => [a.id, a]));
    return ranked
        .map((t) => byId.get(t.id))
        .filter((a) => a && !skip.has(a.id)
            && !(a.tested > 0 && now - new Date(a.tested_at).getTime() < RETEST_AFTER_MS && !missingStart(a)));
}

const entryOf = (a) => (a.type === 'stalker'
    ? { type: 'stalker', server: a.url, mac: a.mac_address }
    : { type: 'xtream', server: a.url, username: a.username, password: a.password });

async function run(userId, n, state) {
    const skip = new Set(); // tested this run, or not testable now
    const inUse = new Set((await pg.query('SELECT DISTINCT source_id FROM multiview_streams WHERE user_id = $1', [userId])).rows.map((r) => r.source_id));
    inUse.forEach((id) => skip.add(id));
    // Tried in the last day without learning anything (connections in use, rate limited): leave them be.
    const triedLately = await pg.query(
        `SELECT w.source_id FROM source_sweep_tries w
           LEFT JOIN source_stream_tests t ON t.source_id = w.source_id
          WHERE w.tried_at > now() - interval '1 day' AND (t.tested_at IS NULL OR t.tested_at < w.tried_at - interval '1 minute')`
    );
    triedLately.rows.forEach((r) => skip.add(r.source_id));
    while (state.tested.length < MAX_TESTS_PER_RUN) {
        const rows = await top.loadAccounts(userId);
        const next = candidates(rows, n, skip, Date.now()).slice(0, MAX_TESTS_PER_RUN - state.tested.length);
        if (!next.length) break;
        state.total = state.tested.length + next.length;
        const queue = [...next];
        await Promise.all(Array.from({ length: Math.min(CONCURRENT, queue.length) }, async () => {
            while (queue.length) {
                // The user started something of their own: stop here, it resumes on a later visit.
                if (foreground.yielding()) { queue.length = 0; state.paused = true; return; }
                const a = queue.shift();
                skip.add(a.id);
                state.current = top.hostOf(a.url);
                let r;
                try {
                    const signal = foreground.backgroundSignal();
                    r = await accountCheck.checkAccount(entryOf(a), signal, { part: 'stream' });
                    if (signal.aborted) { queue.length = 0; state.paused = true; return; } // cut short: nothing learned
                } catch (e) {
                    r = { stream: 'notTested', streamReason: e.message };
                }
                if (/stream testing unavailable/i.test(r.streamReason || '')) { queue.length = 0; state.error = r.streamReason; return; }
                const kept = await record(a.id, r).catch((e) => { logger.warn(`[top-accounts] keeping ${a.id}'s test: ${e.message}`); return false; });
                await noteTry(a.id, kept ? r.stream : `not kept: ${r.streamReason || r.stream}`).catch(() => {});
                state.tested.push({ id: a.id, result: r.stream, passes: r.streamPasses ?? null, reason: r.streamReason || null, kept });
                state.done = state.tested.length;
            }
        }));
        if (state.error || state.paused) break;
    }
}

/**
 * Start a run if none is going and the last ended long enough ago (or a bigger
 * n was asked for). Returns the status either way; never waits for the run.
 */
function ensure(userId, n) {
    const s = stateOf(userId);
    if (s?.running) return status(userId);
    if (foreground.yielding()) return { ...status(userId), running: false, paused: true };
    if (s && !s.paused && s.n >= n && Date.now() - s.finishedAt < RUN_EVERY_MS) return status(userId);
    const state = { running: true, paused: false, n, done: 0, total: 0, current: null, tested: [], startedAt: Date.now(), finishedAt: null, error: null };
    runs.set(userId, state);
    const tellSweep = () => processEvents.emit('verifying', { userId });
    tellSweep();
    const telling = setInterval(tellSweep, TELL_SWEEP_MS);
    run(userId, n, state)
        .catch((e) => { state.error = e.message; logger.warn(`[top-accounts] verify: ${e.message}`); })
        .finally(() => {
            clearInterval(telling);
            state.running = false;
            state.current = null;
            state.finishedAt = Date.now();
            const played = state.tested.filter((t) => t.result === 'plays').length;
            if (state.tested.length) logger.info(`[top-accounts] verified ${state.tested.length} account(s) for user ${userId}: ${played} played`);
        });
    return status(userId);
}

module.exports = { ensure, status, noteTry, _test: { record, candidates, runs, run } };
