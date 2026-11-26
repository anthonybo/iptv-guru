/**
 * Which of a user's accounts actually play (2026-11-25), for Movies & TV.
 *
 * 73,601 of 172,708 movie titles sat only on accounts whose last stream test
 * failed, so most searches led to titles that could not play. The catalog
 * (vod_catalog_*) lists each title's accounts in source_ids; a title plays when
 * one of them passed a stream test recently. Stream tests come from the
 * background tester (accountSweep, one account every 90 s, oldest first) and
 * from the user's own tests, so this list keeps itself current.
 *
 * null means "don't filter": a user with no passing tests at all (a new
 * install) sees everything rather than an empty page.
 */
const pg = require('./postgresService');

const FRESH_DAYS = 14; // the sweep re-tests every account well inside this
const TTL_MS = 60 * 1000;
const cache = new Map(); // userId -> { at, ids }

async function workingSources(userId) {
    const hit = cache.get(userId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.ids;
    const r = await pg.query(
        `SELECT s.id FROM iptv_sources s JOIN source_stream_tests t ON t.source_id = s.id
          WHERE s.user_id = $1 AND t.passed > 0 AND t.tested_at > now() - make_interval(days => $2)`,
        [userId, FRESH_DAYS]);
    const ids = r.rows.length ? r.rows.map((x) => x.id) : null;
    cache.set(userId, { at: Date.now(), ids });
    return ids;
}

/** A copy's account, in one word: works (passed recently), untested, or fails. */
function accountState(t, now = Date.now()) {
    if (!t || t.tested_at == null) return 'untested';
    if (t.passed > 0) return now - new Date(t.tested_at).getTime() < FRESH_DAYS * 864e5 ? 'works' : 'untested';
    return 'fails';
}

const forget = (userId) => cache.delete(userId);

module.exports = { workingSources, accountState, forget, FRESH_DAYS };
