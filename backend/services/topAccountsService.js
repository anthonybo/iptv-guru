/**
 * Top accounts (2026-11-25): which accounts to use right now, ranked from all
 * of a user's accounts on seven signals.
 *
 *   plays 30 · picture 15 · start 10 · room 15 · left 15 · usa 10 · near 5
 *
 * - Each signal becomes 0..1. A signal never measured (no stream test, no
 *   expiry listed) counts neither for nor against an account, but the score is
 *   trimmed for how much of the weight is unknown, so a fully measured 88
 *   beats a guessed 88.
 * - Left out entirely: expired, a last test where nothing played, disabled, or
 *   reported by the provider as not Active.
 * - One per server by default: ranked straight, 9 of the top 10 were kstv.us
 *   accounts, and one outage there would take out the whole list. Hosts that
 *   share a login (same username and password, or same MAC) are one panel
 *   under two names and count as one server.
 *
 * Stream tests come from source_stream_tests (migration 077): the page's
 * "Test streams", Bulk Add's account check, and a one-time import of what the
 * browser had stored before tests were kept on the server.
 */
const pg = require('./postgresService');

const WEIGHTS = { plays: 30, picture: 15, speed: 10, conns: 15, time: 15, usa: 10, near: 5 };

// "USA | ESPN+", "US| SPORTS", "United States - News", "US/CA …"
const USA_CATEGORY = String.raw`^\s*\|?\s*(us|usa|united states|us/ca)\y`;
// 4K categories ("UHD | Sports", "4K MOVIES"): how many 4K channels an account lists.
const UHD_CATEGORY = String.raw`\y(4k|uhd|2160p)\y`;
const NEAR = /United States|Canada/;
// A test failure that is the provider refusing this login, not the server failing.
const LOGIN_REFUSED = /HTTP 40[13]|unauthori[sz]ed|forbidden/;
const EUROPE = /Germany|France|Netherlands|United Kingdom|Italy|Spain|Poland|Belgium|Sweden|Switzerland|Austria|Ireland|Portugal|Czech|Denmark|Norway|Finland/;
// Max connections above this are a panel's junk (4000, 234234), not a reading.
const MAX_REAL_CONNECTIONS = 100;

const clamp = (x) => Math.max(0, Math.min(1, x));

const heightOf = (resolution) => {
    const m = /(\d{3,4})p/i.exec(String(resolution || ''));
    return m ? Number(m[1]) : null;
};

// 4K tops the scale (2026-11-25: 1080p used to, and no test ever tried a 4K channel).
const pictureValue = (h) => (h == null ? null : h >= 2000 ? 1 : h >= 1080 ? 0.85 : h >= 720 ? 0.65 : h >= 540 ? 0.45 : h >= 480 ? 0.3 : 0.15);

const hostOf = (url) => {
    try { return new URL(url).hostname.toLowerCase(); } catch (_) { return String(url || '').toLowerCase(); }
};

/** Days until an expiry stored as unix seconds (text), or null. */
const daysLeft = (exp, now) => (exp && /^\d+$/.test(String(exp)) ? Math.round((Number(exp) * 1000 - now) / 864e5) : null);

/** A test's summary from its per-channel results: passed, tested, best height, median start. */
function summarizeTest(results, { passed, tested } = {}) {
    const rows = Array.isArray(results) ? results : [];
    const played = rows.filter((r) => r && r.status === 'passed');
    // The 4K probe (r.uhd) counts for best picture only, not for plays or start time.
    const sample = rows.filter((r) => r && !r.uhd);
    const heights = played.map((r) => heightOf(r.resolution)).filter((h) => h != null);
    const ms = played.filter((r) => !r.uhd).map((r) => Number(r.responseTime)).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
    return {
        passed: Number.isFinite(passed) ? passed : sample.filter((r) => r.status === 'passed').length,
        tested: Number.isFinite(tested) ? tested : sample.length,
        bestHeight: heights.length ? Math.max(...heights) : null,
        medianMs: ms.length ? ms[Math.floor(ms.length / 2)] : null,
    };
}

/**
 * An Xtream panel that answers with exp_date null and status Active is saying the
 * account never expires (2026-12-11: portal5458.com, read from player_api). Same
 * reading as Bulk Add's check. A portal (MAC) with no date says nothing either way.
 */
const noExpiry = (a) => a.type === 'xtream' && (a.exp_date == null || a.exp_date === '')
    && /^active$/i.test(a.account_status || '');

/** The account's seven readings as 0..1 (null = never measured). */
function signalsOf(a, now = Date.now()) {
    const days = daysLeft(a.exp_date, now);
    const mc = a.max_connections > 0 && a.max_connections <= MAX_REAL_CONNECTIONS ? a.max_connections : null;
    const tested = a.tested > 0;
    return {
        plays: tested ? a.passed / a.tested : null,
        picture: tested ? pictureValue(a.best_height) : null,
        speed: tested && a.median_ms ? clamp((6000 - a.median_ms) / 5000) : null,
        conns: mc ? clamp((Math.log2(Math.min(mc, 10)) / Math.log2(10)) * 0.85 + (mc >= 2 ? 0.15 : 0)) : null,
        time: noExpiry(a) ? 1 : days == null ? null : clamp(days / 365),
        usa: clamp(Math.log10(1 + (a.usa_channels || 0)) / Math.log10(1 + 3000)),
        near: !a.server_country ? null : NEAR.test(a.server_country) ? 1 : EUROPE.test(a.server_country) ? 0.6 : 0.35,
    };
}

const TEST_SIGNALS = new Set(['plays', 'picture', 'speed']);

/**
 * How much a stream test still counts: fully for two weeks, fading to 0.3 at
 * 90 days. #1 on the first live ranking (2026-11-25) rode a 5/5 from 73 days
 * before; a test that old says little about tonight.
 */
function freshnessOf(testedAt, now = Date.now()) {
    if (!testedAt) return 1;
    const days = (now - new Date(testedAt).getTime()) / 864e5;
    if (!(days > 14)) return 1;
    return Math.max(0.3, 1 - ((days - 14) / 76) * 0.7);
}

/**
 * Score out of 100 and how much of the weight was measured (0..1). The test
 * signals count `freshness` of their weight; the rest of it is unknown.
 */
function scoreOf(signals, weights = WEIGHTS, freshness = 1) {
    let total = 0, known = 0, sum = 0;
    for (const [k, w0] of Object.entries(weights)) {
        total += w0;
        const w = TEST_SIGNALS.has(k) ? w0 * freshness : w0;
        if (signals[k] != null) { known += w; sum += w * signals[k]; }
    }
    if (!known || !total) return { score: 0, known: 0 };
    const share = known / total;
    return { score: Math.round((sum / known) * 100 * (0.6 + 0.4 * share)), known: share };
}

/** Why an account is left out, or null. */
function gateOf(a, now = Date.now()) {
    if (a.is_active === false) return 'disabled';
    const days = daysLeft(a.exp_date, now);
    if (days != null && days < 0) return 'expired';
    if (a.tested > 0 && a.passed === 0) return 'noVideo';
    if (a.account_status && !/^active$/i.test(a.account_status)) return 'inactive';
    return null;
}

/**
 * Server key per account: its host, with hosts that share a login merged
 * (union-find), so one panel under two names counts once.
 */
function serverKeys(accounts) {
    const parent = new Map();
    const find = (h) => { while (parent.get(h) !== h) { parent.set(h, parent.get(parent.get(h))); h = parent.get(h); } return h; };
    const union = (x, y) => { const a = find(x), b = find(y); if (a !== b) parent.set(b, a); };
    const byLogin = new Map();
    for (const a of accounts) {
        const h = hostOf(a.url);
        if (!parent.has(h)) parent.set(h, h);
        const login = a.type === 'stalker' ? (a.mac_address && `mac:${String(a.mac_address).toLowerCase()}`)
            : (a.username && a.password ? `up:${a.username}\u0000${a.password}` : null);
        if (!login) continue;
        if (byLogin.has(login)) union(byLogin.get(login), h); else byLogin.set(login, h);
    }
    return new Map(accounts.map((a) => [a.id, find(hostOf(a.url))]));
}

/**
 * Rank accounts. Pure: takes rows (see loadAccounts) and returns the top n.
 * @returns {{top: object[], ranked: number, leftOut: object, untested: number}}
 */
// A server's newest test that played nothing outweighs its other accounts'
// older passes for this long: they share one backend, so a dead server stays
// dead whichever login asks. Only a failure that points at the server counts
// (no connection, timeout, 5xx, blocked): a login refused (401/403) is that
// account's problem. 2026-11-25: one kstv.us account got 401 on every channel
// while another played 5/5 the same day; pulling all 126 would have been wrong.
const SERVER_FAILURE_HOLDS_MS = 3 * 864e5;

const timeOf = (t) => (t ? new Date(t).getTime() : 0);

/** Each server's newest test: { at, passed, id }. */
function newestTestByServer(accounts, keys) {
    const out = new Map();
    for (const a of accounts) {
        if (!(a.tested > 0)) continue;
        const k = keys.get(a.id);
        const at = timeOf(a.tested_at);
        if (!out.has(k) || at > out.get(k).at) out.set(k, { at, passed: a.passed, id: a.id, serverFault: !!a.server_fault });
    }
    return out;
}

// The list only shows accounts verified this recently (a test that played at
// least one channel). 2026-11-25: the first lists trusted 5/5 tests from weeks
// before; the accounts behind #2 and #3 no longer logged in (auth 0, 404).
const VERIFIED_FOR_MS = 7 * 864e5;

/** Whether an account has a recent enough test that played something. */
const verified = (a, now) => a.tested > 0 && a.passed > 0 && now - timeOf(a.tested_at) < VERIFIED_FOR_MS;

/**
 * `verifiedOnly` (the list): only accounts with a recent passing test.
 * Without it (the verifier's candidates): everyone not left out, so the
 * verifier can see who would rank and test them.
 */
function rank(accounts, { n = 5, spread = true, weights = WEIGHTS, now = Date.now(), verifiedOnly = false } = {}) {
    const leftOut = { expired: 0, noVideo: 0, inactive: 0, disabled: 0, serverFailing: 0, notVerified: 0 };
    const keys = serverKeys(accounts);
    const newest = newestTestByServer(accounts, keys);
    const scored = [];
    const untestedIds = [];
    for (const a of accounts) {
        let gate = gateOf(a, now);
        const latest = newest.get(keys.get(a.id));
        if (!gate && latest && latest.id !== a.id && latest.passed === 0 && latest.serverFault
            && now - latest.at < SERVER_FAILURE_HOLDS_MS && latest.at > timeOf(a.tested_at)) gate = 'serverFailing';
        if (!gate && verifiedOnly && !verified(a, now)) gate = 'notVerified';
        if (gate) { leftOut[gate] += 1; continue; }
        if (!(a.tested > 0)) untestedIds.push(a.id);
        const signals = signalsOf(a, now);
        const { score, known } = scoreOf(signals, weights, a.tested > 0 ? freshnessOf(a.tested_at, now) : 1);
        scored.push({ a, signals, score, known, server: keys.get(a.id), fresh: verified(a, now) });
    }
    // Ties: more measured first, then more connections, then id for stability.
    scored.sort((x, y) => y.score - x.score || y.known - x.known || (y.a.max_connections || 0) - (x.a.max_connections || 0) || x.a.id - y.a.id);
    const perServer = new Map();
    for (const s of scored) perServer.set(s.server, (perServer.get(s.server) || 0) + 1);
    const seen = new Set();
    const picked = [];
    for (const s of scored) {
        if (picked.length >= n) break;
        if (spread && seen.has(s.server)) continue;
        seen.add(s.server);
        picked.push(s);
    }
    const top = picked.map(({ a, signals, score, known, server, fresh }) => ({
        id: a.id,
        verified: fresh,
        type: a.type,
        host: hostOf(a.url),
        server,
        login: a.nickname || a.username || a.mac_address || null,
        score,
        known: Math.round(known * 100),
        siblings: spread ? perServer.get(server) - 1 : 0,
        signals,
        readings: {
            passed: a.tested > 0 ? a.passed : null,
            tested: a.tested > 0 ? a.tested : null,
            bestHeight: a.best_height ?? null,
            medianMs: a.median_ms ?? null,
            maxConnections: a.max_connections > 0 && a.max_connections <= MAX_REAL_CONNECTIONS ? a.max_connections : null,
            daysLeft: daysLeft(a.exp_date, now),
            noExpiry: noExpiry(a),
            usaChannels: a.usa_channels || 0,
            uhdChannels: a.uhd_channels || 0,
            city: a.server_city || null,
            country: a.server_country || null,
            testedAt: a.tested_at || null,
            testOrigin: a.origin || null,
        },
    }));
    return { top, ranked: scored.length, leftOut, untested: untestedIds.length, untestedIds, weights };
}

/** The user's accounts with everything rank() reads. */
async function loadAccounts(userId) {
    const r = await pg.query(
        `SELECT s.id, s.type, s.url, s.username, s.password, s.mac_address, s.nickname, s.is_active,
                s.account_status, s.exp_date, s.max_connections, s.server_country, s.server_city,
                t.passed, t.tested, t.best_height, t.median_ms, t.tested_at, t.origin,
                (t.passed = 0 AND t.results::text !~* $3) AS server_fault,
                COALESCE(u.us, 0)::int AS usa_channels,
                COALESCE(k.uhd, 0)::int AS uhd_channels
           FROM iptv_sources s
           LEFT JOIN source_stream_tests t ON t.source_id = s.id
           LEFT JOIN (SELECT c.source_id, sum(c.channel_count) AS us
                        FROM iptv_source_categories c
                        JOIN iptv_sources x ON x.id = c.source_id AND x.user_id = $1
                       WHERE c.category ~* $2
                       GROUP BY c.source_id) u ON u.source_id = s.id
           LEFT JOIN (SELECT c.source_id, sum(c.channel_count) AS uhd
                        FROM iptv_source_categories c
                        JOIN iptv_sources x ON x.id = c.source_id AND x.user_id = $1
                       WHERE c.category ~* $4
                       GROUP BY c.source_id) k ON k.source_id = s.id
          WHERE s.user_id = $1`,
        [userId, USA_CATEGORY, LOGIN_REFUSED.source, UHD_CATEGORY]
    );
    return r.rows;
}

async function topAccounts(userId, opts = {}) {
    return rank(await loadAccounts(userId), opts);
}

const slimResults = (results) => (Array.isArray(results) ? results : []).slice(0, 21).map((r) => ({
    channelName: r.channelName ?? r.name ?? null,
    category: r.category ?? null,
    status: r.status,
    error: r.error ?? null,
    resolution: r.resolution ?? null,
    responseTime: Number.isFinite(Number(r.responseTime)) ? Number(r.responseTime) : null,
    ...(r.uhd ? { uhd: true } : {}),
}));

/**
 * Keep an account's newest stream test. `testedAt` older than the stored row
 * is ignored (a browser import must not overwrite a newer server test).
 */
async function recordStreamTest(sourceId, { results, passed, tested, origin = 'test', testedAt = null }, db = pg) {
    const sum = summarizeTest(results, { passed, tested });
    if (!(sum.tested > 0)) return false;
    const r = await db.query(
        `INSERT INTO source_stream_tests (source_id, passed, tested, best_height, median_ms, results, origin, tested_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, COALESCE($8::timestamptz, now()))
         ON CONFLICT (source_id) DO UPDATE SET
            passed = EXCLUDED.passed, tested = EXCLUDED.tested, best_height = EXCLUDED.best_height,
            median_ms = EXCLUDED.median_ms, results = EXCLUDED.results, origin = EXCLUDED.origin,
            tested_at = EXCLUDED.tested_at
         WHERE source_stream_tests.tested_at <= EXCLUDED.tested_at`,
        [sourceId, sum.passed, sum.tested, sum.bestHeight, sum.medianMs, JSON.stringify(slimResults(results)), origin,
            testedAt ? new Date(testedAt).toISOString() : null]
    );
    return r.rowCount > 0;
}

/**
 * Tests the browser holds (localStorage), or Bulk Add's check results, for the
 * user's own accounts. `entries`: { [sourceId]: { passed, tested, testedAt, diagnostics: { results } } }
 */
async function importTests(userId, entries, origin = 'browser') {
    const ids = Object.keys(entries || {}).map(Number).filter(Number.isInteger);
    if (!ids.length) return { saved: 0 };
    const own = new Set((await pg.query('SELECT id FROM iptv_sources WHERE user_id = $1 AND id = ANY($2)', [userId, ids])).rows.map((r) => r.id));
    let saved = 0;
    for (const id of ids) {
        if (!own.has(id)) continue;
        const e = entries[id] || {};
        const ok = await recordStreamTest(id, {
            results: e.diagnostics?.results || e.results || [],
            passed: Number(e.passed), tested: Number(e.tested), origin,
            testedAt: Number.isFinite(Number(e.testedAt)) ? Number(e.testedAt) : null,
        });
        if (ok) saved += 1;
    }
    return { saved };
}

/**
 * loadAccounts, reused for up to maxAgeMs (2026-11-26). The sources map polls /source-stats
 * every 2 minutes per open tab, and each load runs a regex over every category (~60k rows,
 * 260 ms warm, logged slow 64 times in 2 days). A minute-old score is fine there.
 */
const accountsCache = new Map(); // userId -> { at, promise }
function loadAccountsCached(userId, maxAgeMs = 60 * 1000) {
    const hit = accountsCache.get(userId);
    if (hit && Date.now() - hit.at < maxAgeMs) return hit.promise;
    const promise = loadAccounts(userId);
    accountsCache.set(userId, { at: Date.now(), promise });
    promise.catch(() => accountsCache.delete(userId)); // a failure isn't kept
    return promise;
}

module.exports = {
    WEIGHTS, USA_CATEGORY, summarizeTest, signalsOf, scoreOf, freshnessOf, gateOf, serverKeys, rank,
    loadAccounts, loadAccountsCached, topAccounts, recordStreamTest, importTests, hostOf,
};
