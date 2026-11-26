/**
 * The Channels page's faceted table (2026-11-23): every account copy of a
 * channel, narrowed by search and facets with counts, each copy carrying its
 * last real stream test (channel_feed_tests, migration 076).
 *
 * Reads iptv_channels_search (one table, indexed by owner + name, trigram on
 * name) rather than the per-account iptv_channels partitions: across 368
 * accounts the partitions answer "all channels by name" in 30 s or never.
 */
const pg = require('./postgresService');
const { testChannel } = require('./streamTest');

const SEARCH_TIMEOUT_MS = parseInt(process.env.CHANNEL_SEARCH_TIMEOUT_MS, 10) || 15000;
const FACET_TIMEOUT_MS = parseInt(process.env.CHANNEL_FACET_TIMEOUT_MS, 10) || 8000;
// Rows that only separate a provider's list ("##### ESPN PLAY #####").
const DIVIDER_RE = '^\\s*[#=*~_|.-]{3,}';
// Names led by ASCII punctuation or a space ("?? IRAN ??", "#1 …", "(US) …")
// list after the rest, so a name-ordered list opens on real names. Letters in
// any script, and digits, lead.
const SYMBOL_LED_RE = '^[ -/:-@\\[-`{-~]';
// The same names as byte ranges, which an index can read directly. Within one
// category the pattern made Postgres fetch every row of it to test the name
// ("Drama", 42k rows: 15 s on a swapping laptop).
const SYMBOL_LED_RANGES = "(cs.name < '0' OR (cs.name >= ':' AND cs.name < 'A') OR (cs.name >= '[' AND cs.name < 'a') OR (cs.name >= '{' AND cs.name < E'\\x7f'))";
// A feed that took this long to answer plays, but slowly.
const SLOW_MS = parseInt(process.env.CHANNEL_SLOW_MS, 10) || 5000;
const HEALTH = ['ok', 'slow', 'failed', 'untested'];
// Every category, largest first (5,005 across all accounts on 2026-11-24).
const CATEGORY_LIMIT = 10000;
const SORTS = {
    // A search's own order: as its trigram index finds the matches. Sorting
    // every match by name first ("espn": ~119k copies) passed 15 s.
    match: [],
    name: ['cs.name'],
    account: ['s.name', 'cs.name'],
    category: ['cs.group_title', 'cs.name'],
    tested: ['t.tested_at', 'cs.name'],
};

const list = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean);
// Category names exactly as stored: providers use trailing spaces ("USA ") and
// commas in them, so they are neither trimmed nor split (2026-11-24: "USA " was
// trimmed to "USA" and matched nothing). Send one `category` parameter per name.
const exact = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String).filter((x) => x.length > 0);

/** Filters from a query string (repeated or comma-separated values). */
function parseFilters(q = {}) {
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(q.limit, 10) || 100));
    return {
        search: String(q.search || '').trim(),
        categories: exact(q.category),
        sources: list(q.source).map((x) => parseInt(x, 10)).filter(Number.isFinite),
        guide: q.guide === 'has' || q.guide === 'missing' ? q.guide : null,
        health: list(q.health).filter((h) => HEALTH.includes(h)),
        sort: SORTS[q.sort] ? q.sort : (String(q.search || '').trim() ? 'match' : 'name'),
        dir: q.dir === 'desc' ? 'desc' : 'asc',
        categoryQuery: String(q.categoryQuery || '').trim(),
        page,
        limit,
    };
}

const likePattern = (text) => `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

/**
 * WHERE clauses for the filters, on iptv_channels_search cs and
 * channel_feed_tests t. `skip` leaves one facet's own filter out, so its counts
 * show what picking another value would give.
 */
function conditions(userId, f, { skip = null } = {}) {
    const params = [userId];
    const p = (v) => { params.push(v); return `$${params.length}`; };
    // Nameless copies (hundreds of thousands in one radio category) can't be
    // found or told apart; `> ''` hides them and lets the name index start past them.
    const where = ['cs.user_id = $1', "cs.name > ''", `cs.name !~ '${DIVIDER_RE}'`];
    if (f.search) where.push(`cs.name ILIKE ${p(likePattern(f.search))}`);
    if (skip !== 'category' && f.categories.length) where.push(`cs.group_title = ANY(${p(f.categories)}::text[])`);
    if (skip !== 'account' && f.sources.length) where.push(`cs.source_id = ANY(${p(f.sources)}::int[])`);
    if (skip !== 'guide' && f.guide === 'has') where.push(`COALESCE(cs.tvg_id, '') <> ''`);
    if (skip !== 'guide' && f.guide === 'missing') where.push(`COALESCE(cs.tvg_id, '') = ''`);
    if (skip !== 'health' && f.health.length) {
        const tested = f.health.filter((h) => h !== 'untested');
        const any = [];
        if (tested.length) any.push(`t.status = ANY(${p(tested)}::text[])`);
        if (f.health.includes('untested')) any.push('t.status IS NULL');
        where.push(`(${any.join(' OR ')})`);
    }
    return { where, params, p };
}

const joins = (table) => `FROM ${table} cs
    JOIN iptv_sources s ON s.id = cs.source_id
    LEFT JOIN channel_feed_tests t ON t.source_id = cs.source_id AND t.channel_id = cs.channel_id`;
const FROM = joins('iptv_channels_search');

/**
 * Where to read the picked accounts' copies. An account saved moments ago
 * reaches iptv_channels_search only when channelSearchSync rebuilds it (73 s
 * after the save on 2026-11-24), and "View channels" on it showed nothing; until
 * then its copies are read from its own iptv_channels partition.
 */
const pendingOf = async (ids) => (ids.length
    ? (await pg.query('SELECT source_id FROM channel_search_pending WHERE source_id = ANY($1::int[])', [ids])).rows.map((r) => r.source_id)
    : []);

// Picking up to this many accounts reads them from their own partitions.
// 2026-11-25: one 52k-channel tvmate.icu account timed out at 15 s from
// iptv_channels_search (its rows are scattered through 6.3M, two random-read
// passes); its partition, written in one COPY, answers the same page in ~1 s cold.
const PARTITION_READ_MAX = 20;

async function copiesFrom(f) {
    if (!f.sources.length) return FROM;
    if (f.sources.length <= PARTITION_READ_MAX) {
        return joins(`(SELECT c.source_id, c.channel_id::text, c.name::text, c.logo_url::text, c.stream_url::text, c.group_title::text, c.tvg_id::text, src.user_id
                         FROM iptv_channels c JOIN iptv_sources src ON src.id = c.source_id WHERE c.source_id IN (${f.sources.join(',')}))`);
    }
    const pending = await pendingOf(f.sources);
    if (!pending.length) return FROM;
    const ready = f.sources.filter((id) => !pending.includes(id));
    // Literal ids (parsed integers), so Postgres reads only those partitions.
    const parts = [];
    if (ready.length) {
        parts.push(`SELECT source_id, channel_id::text, name::text, logo_url::text, stream_url::text, group_title::text, tvg_id::text, user_id
                      FROM iptv_channels_search WHERE source_id IN (${ready.join(',')})`);
    }
    parts.push(`SELECT c.source_id, c.channel_id::text, c.name::text, c.logo_url::text, c.stream_url::text, c.group_title::text, c.tvg_id::text, src.user_id
                  FROM iptv_channels c JOIN iptv_sources src ON src.id = c.source_id WHERE c.source_id IN (${pending.join(',')})`);
    return joins(`(${parts.join(' UNION ALL ')})`);
}

const COLUMNS = `cs.source_id AS "sourceId", cs.channel_id AS id, cs.name, cs.logo_url AS logo, cs.stream_url AS url,
                        cs.group_title AS "groupTitle", cs.tvg_id AS "tvgId",
                        s.name AS "sourceName", s.type AS "sourceType",
                        regexp_replace(COALESCE(s.url, ''), '^[a-z]+://([^/:]+).*$', '\\1') AS host,
                        t.status AS "feedStatus", t.resolution, t.response_ms AS "responseMs",
                        t.error AS "feedError", t.tested_at AS "testedAt"`;

/**
 * A page in name order, real names first: names led by punctuation or a space
 * ("?? IRAN ??", "#1 …") come after the rest. Each part is its own ordered read
 * taking only as many rows as the page can need, merged:
 *  - per picked category, from the (user_id, group_title, name) index (with
 *    `group_title = ANY(...)` Postgres walked the whole name index: "Comedy"
 *    past 15 s on 2026-11-23);
 *  - for picked accounts, by account and sorted (a few thousand rows), rather
 *    than walking 5M names for theirs (7.9 s for one account).
 */
async function listByName(userId, f, offset) {
    const from = await copiesFrom(f);
    const { where, params, p } = conditions(userId, f, { skip: f.categories.length ? 'category' : null });
    where.push('octet_length(cs.name) <= 2000');
    const take = offset + f.limit + 1;
    const dir = f.dir.toUpperCase();
    // `|| ''` keeps Postgres off the name index for the order, so it reads the accounts' rows and sorts them.
    const key = f.sources.length ? "(cs.name || '')" : 'cs.name';
    const branches = [];
    for (const cat of (f.categories.length ? f.categories : [null])) {
        const catCond = cat == null ? '' : ` AND cs.group_title = ${p(cat)}`;
        // Within one category, (group_title, name) is name order and is exactly
        // the category index, so Postgres reads only that category's range.
        const order = cat == null || f.sources.length ? `${key} ${dir}` : `cs.group_title, cs.name ${dir}`;
        // In byte order every name led by a space or !"#$%&'()*+,-./ sorts before
        // '0'; starting the real-names read there lets the index skip them all.
        branches.push(`(SELECT ${COLUMNS}, 0 AS seg ${from}
                 WHERE ${where.join(' AND ')}${catCond} AND cs.name >= '0' AND cs.name !~ '${SYMBOL_LED_RE}'
                 ORDER BY ${order} LIMIT ${take})`);
        branches.push(`(SELECT ${COLUMNS}, 1 AS seg ${from}
                 WHERE ${where.join(' AND ')}${catCond} AND ${cat == null ? `cs.name ~ '${SYMBOL_LED_RE}'` : SYMBOL_LED_RANGES}
                 ORDER BY ${order} LIMIT ${take})`);
    }
    const sql = `SELECT * FROM (${branches.join(' UNION ALL ')}) u
                 ORDER BY seg, name ${dir}, "sourceId", id
                 LIMIT ${p(f.limit + 1)} OFFSET ${p(offset)}`;
    const r = await pg.queryWithTimeout(sql, params, SEARCH_TIMEOUT_MS);
    const rows = r.rows.map(({ seg, ...row }) => row);
    return { rows: rows.slice(0, f.limit), hasMore: rows.length > f.limit, page: f.page, limit: f.limit };
}

/** One page of account copies. */
async function listCopies(userId, f) {
    const offset = (f.page - 1) * f.limit;
    if (f.sort === 'name') return listByName(userId, f, offset);
    const from = await copiesFrom(f);
    const { where, params, p } = conditions(userId, f);
    // The partial (user_id, name) indexes only cover names up to 2000 bytes.
    if (f.sort === 'category') where.push('octet_length(cs.name) <= 2000');
    const [first, ...rest] = SORTS[f.sort];
    const nulls = f.sort === 'tested' ? ' NULLS LAST' : '';
    const order = first
        ? `ORDER BY ${[`${first} ${f.sort === 'tested' ? (f.dir === 'asc' ? 'DESC' : 'ASC') : f.dir.toUpperCase()}${nulls}`, ...rest, 'cs.source_id', 'cs.channel_id'].join(', ')}`
        : '';
    const sql = `SELECT ${COLUMNS}
                 ${from}
                 WHERE ${where.join(' AND ')}
                 ${order}
                 LIMIT ${p(f.limit + 1)} OFFSET ${p(offset)}`;
    const r = await pg.queryWithTimeout(sql, params, SEARCH_TIMEOUT_MS);
    return { rows: r.rows.slice(0, f.limit), hasMore: r.rows.length > f.limit, page: f.page, limit: f.limit };
}

async function timed(sql, params) {
    try {
        return (await pg.queryWithTimeout(sql, params, FACET_TIMEOUT_MS)).rows;
    } catch (e) {
        if (e.code === '57014') return null; // counted too long: no counts, never made-up ones
        throw e;
    }
}

const withSelected = (rows, selected, key) => {
    const have = new Set(rows.map((r) => String(r[key])));
    return [...rows, ...selected.filter((s) => !have.has(String(s))).map((s) => ({ [key]: s, count: 0 }))];
};

/**
 * Counts for each facet. With a search, guide or health filter they are
 * counted over the matching copies (each facet ignoring its own filter);
 * otherwise category and account sizes come from the kept per-account counts
 * (iptv_source_categories, iptv_sources.channel_count), which are exact and
 * instant. A facet that cannot be counted in time comes back null.
 */
async function facets(userId, f) {
    const scan = Boolean(f.search || f.guide || f.health.length);
    const catLike = f.categoryQuery ? likePattern(f.categoryQuery) : null;
    if (!scan) {
        const params = [userId];
        const add = (v) => { params.push(v); return `$${params.length}`; };
        const srcCond = f.sources.length ? ` AND s.id = ANY(${add(f.sources)}::int[])` : '';
        const catCond = catLike ? ` AND sc.category ILIKE ${add(catLike)}` : '';
        // A picked account saved moments ago has no kept counts until
        // channelSearchSync rebuilds it (the Category menu showed nothing for
        // ~50 s on 2026-11-24): count its own partition instead.
        const pending = await pendingOf(f.sources);
        const kept = pending.length
            ? `(SELECT source_id, category, channel_count FROM iptv_source_categories WHERE source_id <> ALL(ARRAY[${pending.join(',')}]::int[])
                UNION ALL
                SELECT source_id, category, COUNT(*)::int FROM iptv_channels
                 WHERE source_id IN (${pending.join(',')}) AND category IS NOT NULL AND category <> ''
                 GROUP BY source_id, category)`
            : 'iptv_source_categories';
        const categoriesQ = timed(
            `SELECT sc.category AS name, SUM(sc.channel_count)::int AS count
               FROM ${kept} sc JOIN iptv_sources s ON s.id = sc.source_id
              WHERE s.user_id = $1${srcCond}${catCond}
              GROUP BY sc.category ORDER BY count DESC, name LIMIT ${CATEGORY_LIMIT}`, params);
        const aParams = [userId];
        const accountsQ = f.categories.length
            ? timed(
                `SELECT s.id, s.name, regexp_replace(COALESCE(s.url, ''), '^[a-z]+://([^/:]+).*$', '\\1') AS host, SUM(sc.channel_count)::int AS count
                   FROM iptv_source_categories sc JOIN iptv_sources s ON s.id = sc.source_id
                  WHERE s.user_id = $1 AND sc.category = ANY($2::text[])
                  GROUP BY s.id ORDER BY count DESC`, [userId, f.categories])
            : timed(
                `SELECT s.id, s.name, regexp_replace(COALESCE(s.url, ''), '^[a-z]+://([^/:]+).*$', '\\1') AS host, COALESCE(s.channel_count, 0)::int AS count
                   FROM iptv_sources s WHERE s.user_id = $1 ORDER BY count DESC`, aParams);
        const testedQ = timed(
            `SELECT t.status, COUNT(*)::int AS count
               FROM channel_feed_tests t JOIN iptv_channels_search cs ON cs.source_id = t.source_id AND cs.channel_id = t.channel_id
              WHERE cs.user_id = $1${f.sources.length ? ' AND cs.source_id = ANY($2::int[])' : ''}${f.categories.length ? ` AND cs.group_title = ANY($${f.sources.length ? 3 : 2}::text[])` : ''}
              GROUP BY t.status`,
            [userId, ...(f.sources.length ? [f.sources] : []), ...(f.categories.length ? [f.categories] : [])]);
        // Three small reads: run them together.
        const [categories, accounts, tested] = await Promise.all([categoriesQ, accountsQ, testedQ]);
        const total = accounts ? accounts.filter((a) => !f.sources.length || f.sources.includes(a.id)).reduce((n, a) => n + a.count, 0) : null;
        return {
            exact: true,
            total,
            categories: categories && withSelected(categories, catLike ? [] : f.categories, 'name'),
            accounts,
            guide: null, // only counted when a search or filter narrows the copies
            health: tested && total != null ? healthCounts(tested, total) : null,
        };
    }

    const facet = async (skip, select, group, order, extra = '') => {
        const { where, params, p } = conditions(userId, f, { skip });
        const more = typeof extra === 'function' ? extra(p) : extra;
        return timed(`SELECT ${select} ${FROM} WHERE ${where.join(' AND ')}${more} ${group} ${order}`, params);
    };
    const [categories, accounts, guide, health, totalRows] = await Promise.all([
        facet('category', 'cs.group_title AS name, COUNT(*)::int AS count', 'GROUP BY cs.group_title', `ORDER BY count DESC, name LIMIT ${CATEGORY_LIMIT}`,
            (p) => (catLike ? ` AND cs.group_title ILIKE ${p(catLike)}` : '')),
        facet('account', `s.id, s.name, regexp_replace(COALESCE(s.url, ''), '^[a-z]+://([^/:]+).*$', '\\1') AS host, COUNT(*)::int AS count`, 'GROUP BY s.id', 'ORDER BY count DESC LIMIT 400'),
        facet('guide', `COUNT(*) FILTER (WHERE COALESCE(cs.tvg_id, '') <> '')::int AS has, COUNT(*) FILTER (WHERE COALESCE(cs.tvg_id, '') = '')::int AS missing`, '', ''),
        facet('health', `COALESCE(t.status, 'untested') AS status, COUNT(*)::int AS count`, "GROUP BY COALESCE(t.status, 'untested')", ''),
        facet(null, 'COUNT(*)::int AS total', '', ''),
    ]);
    return {
        exact: true,
        total: totalRows ? totalRows[0].total : null,
        categories: categories && withSelected(categories, catLike ? [] : f.categories, 'name'),
        accounts,
        guide: guide ? guide[0] : null,
        health: health ? Object.fromEntries(HEALTH.map((h) => [h, (health.find((r) => r.status === h) || { count: 0 }).count])) : null,
    };
}

function healthCounts(rows, total) {
    const out = { ok: 0, slow: 0, failed: 0, untested: 0 };
    rows.forEach((r) => { out[r.status] = r.count; });
    out.untested = Math.max(0, total - out.ok - out.slow - out.failed);
    return out;
}

/**
 * Test account copies one at a time with the IPTV page's stream test, store
 * each result, and report it through onResult. Accounts a Multi-View tile is
 * streaming from are skipped: many allow one connection, and a test would
 * knock the tile off.
 */
async function testCopies(userId, copies, { signal, onResult, exec } = {}) {
    const pairs = copies.slice(0, 100).map((c) => [parseInt(c.sourceId, 10), String(c.channelId)]).filter(([s, c]) => Number.isFinite(s) && c);
    if (!pairs.length) return { tested: 0 };
    // One query per account, so Postgres reads only that account's partition
    // (a join against the list scanned all of them: 7 s on the test database).
    const bySource = new Map();
    pairs.forEach(([s, c]) => bySource.set(s, [...(bySource.get(s) || []), c]));
    const owned = new Set((await pg.query('SELECT id FROM iptv_sources WHERE user_id = $1 AND id = ANY($2::int[])', [userId, [...bySource.keys()]])).rows.map((r) => r.id));
    const byKey = new Map();
    for (const [sourceId, channelIds] of bySource) {
        if (!owned.has(sourceId)) continue;
        const { rows } = await pg.query(
            `SELECT source_id, channel_id, name, stream_url, group_title, source_type, source_url,
                    source_username, source_password, source_mac
               FROM iptv_channels WHERE source_id = $1 AND channel_id = ANY($2::text[])`,
            [sourceId, channelIds]);
        rows.forEach((r) => byKey.set(`${r.source_id}:${r.channel_id}`, r));
    }
    const inUse = new Set((await pg.query('SELECT DISTINCT source_id FROM multiview_streams WHERE user_id = $1', [userId])).rows.map((r) => r.source_id));
    let tested = 0;
    for (const [sourceId, channelId] of pairs) {
        if (signal && signal.aborted) break;
        const row = byKey.get(`${sourceId}:${channelId}`);
        if (!row) { onResult?.({ sourceId, channelId, status: 'skipped', error: 'channel not found on this account' }); continue; }
        if (inUse.has(sourceId)) { onResult?.({ sourceId, channelId, status: 'skipped', error: 'this account is playing in Multi-View' }); continue; }
        const r = await testChannel(row, { sourceId, ...(exec ? { exec } : {}) }); // tooling failures throw: stop the run
        const status = r.status === 'passed' ? ((r.responseTime || 0) >= SLOW_MS ? 'slow' : 'ok') : 'failed';
        const saved = await pg.query(
            `INSERT INTO channel_feed_tests (source_id, channel_id, status, resolution, response_ms, error, tested_at)
             VALUES ($1, $2, $3, $4, $5, $6, now())
             ON CONFLICT (source_id, channel_id) DO UPDATE SET status = EXCLUDED.status, resolution = EXCLUDED.resolution,
                 response_ms = EXCLUDED.response_ms, error = EXCLUDED.error, tested_at = EXCLUDED.tested_at
             RETURNING tested_at`,
            [sourceId, channelId, status, status === 'failed' ? null : r.resolution, r.responseTime, status === 'failed' ? r.error : null]);
        tested += 1;
        onResult?.({ sourceId, channelId, status, resolution: status === 'failed' ? null : r.resolution, responseMs: r.responseTime,
            error: status === 'failed' ? r.error : null, testedAt: saved.rows[0].tested_at });
    }
    return { tested };
}

module.exports = { parseFilters, listCopies, facets, testCopies, DIVIDER_RE, SLOW_MS };
