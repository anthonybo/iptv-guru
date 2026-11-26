// Channel reads: the Channels page, session channel lists, alternate feeds.
const logger = require('../../utils/logger');
const { queryWithRetry, queryWithTimeout } = require('./core');

/**
 * The Channels page with "Source: All", no search and no category: one page of
 * all a user's channels by name. Sorting iptv_channels by name opens every
 * account's partition (378 on 2026-11-23, ~1,000 scattered reads for the first
 * page, past 30 s on a swapping laptop). iptv_channels_search holds the same
 * channels in one table with a (user_id, name) index, so a page is a single
 * index range. Accounts added in the last minute or two appear once the search
 * rows are rebuilt (channelSearchSync).
 */
const SEARCH_TIMEOUT_MS = parseInt(process.env.CHANNEL_SEARCH_TIMEOUT_MS, 10) || 15000;

async function getAllChannelsPageForUser(userId, { page, limit, search = '' }) {
    const offset = (page - 1) * limit;
    if (search) {
        // A search over every account: the search table's trigram index, not
        // one ILIKE per account partition (those never came back on
        // 2026-11-23). Bounded by a real statement timeout, because a search
        // the browser abandoned for the next keystroke otherwise kept running.
        const result = await queryWithTimeout(`
            SELECT cs.channel_id AS id, cs.name, cs.logo_url AS logo, cs.stream_url AS url,
                   cs.group_title, cs.group_title AS category, cs.tvg_id, cs.source_id AS "sourceId",
                   s.name AS "sourceName", s.type AS "sourceType", s.type AS source_type
            FROM (
                SELECT * FROM iptv_channels_search
                WHERE user_id = $1 AND name ILIKE $2
                LIMIT $3 OFFSET $4
            ) cs
            JOIN iptv_sources s ON s.id = cs.source_id`,
            [userId, `%${search.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`, limit, offset], SEARCH_TIMEOUT_MS);
        const total = offset + result.rows.length + (result.rows.length === limit ? limit : 0);
        return { channels: result.rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }
    const [rows, totals] = await Promise.all([
        queryWithRetry(`
            SELECT cs.channel_id AS id, cs.name, cs.logo_url AS logo, cs.stream_url AS url,
                   cs.group_title, cs.group_title AS category, cs.tvg_id, cs.source_id AS "sourceId",
                   s.name AS "sourceName", s.type AS "sourceType", s.type AS source_type
            FROM (
                SELECT * FROM iptv_channels_search
                WHERE user_id = $1 AND octet_length(name) <= 2000
                ORDER BY name
                LIMIT $2 OFFSET $3
            ) cs
            JOIN iptv_sources s ON s.id = cs.source_id
            ORDER BY cs.name`, [userId, limit, offset]),
        queryWithRetry('SELECT COALESCE(SUM(channel_count), 0)::bigint AS total FROM iptv_sources WHERE user_id = $1', [userId]),
    ]);
    const total = parseInt(totals.rows[0].total, 10) || 0;
    return { channels: rows.rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function getChannelsForSession(sessionId, options = {}) {
    // Extract options with defaults
    const page = parseInt(options.page) || 1;
    const limit = parseInt(options.limit) || 50;
    const search = options.search || '';
    // One or many. Multi-select on the Channels page sends every selected
    // category; a channel belongs to exactly one, so these are OR'd.
    const categoryList = (Array.isArray(options.categoryId)
        ? options.categoryId
        : (options.categoryId ? [options.categoryId] : [])
    ).map((c) => String(c)).filter(Boolean);
    const sourceId = options.sourceId ? parseInt(options.sourceId) : null;
    const userId = options.userId || null;

    if (userId && !sourceId && !categoryList.length) {
        return getAllChannelsPageForUser(userId, { page, limit, search });
    }

    // Use subquery for better query planning performance with large datasets
    // This forces PostgreSQL to use indexes instead of sequential scans
    let query = `
        SELECT c.channel_id as id, c.name, c.logo_url as logo, c.stream_url as url,
               c.group_title, c.category, c.tvg_id, c.source_id as "sourceId",
               s.name as "sourceName", s.type as "sourceType",
               c.source_type, c.source_username, c.source_password, c.source_url, c.source_mac
        FROM iptv_channels c
        JOIN iptv_sources s ON c.source_id = s.id
        WHERE c.source_id IN (SELECT id FROM iptv_sources WHERE session_id = $1 OR user_id = $2)
    `;

    const params = [sessionId, userId];
    let paramIndex = 3;

    // Filter by source_id if provided
    if (sourceId) {
        query += ` AND c.source_id = $${paramIndex}`;
        params.push(sourceId);
        paramIndex++;
    }

    // Filter by search term if provided
    if (search) {
        query += ` AND c.name ILIKE $${paramIndex}`;
        params.push(`%${search}%`);
        paramIndex++;
    }

    // Filter by category if provided
    if (categoryList.length) {
        // = ANY($n) rather than = $n: filtering must happen in SQL for every
        // selected category, not just one. Previously a multi-select sent no
        // category at all, so the server returned the first page of ALL
        // channels and the client filtered that page — if none of those rows
        // happened to be in the chosen categories the page showed "0 matches"
        // while each category plainly had data on its own.
        query += ` AND c.category = ANY($${paramIndex}::text[])`;
        params.push(categoryList);
        paramIndex++;
    }

    // Count total.
    //
    // For SEARCH queries we deliberately SKIP COUNT(*). `name ILIKE '%term%'`
    // is a leading-wildcard scan over ~874k rows with no usable index —
    // measured at 4s ("nhl") to 28s ("sport"). The 2s JS timeout below only
    // abandons the *Promise*; Postgres keeps running the query, so fast
    // typing stacks several multi-second scans that exhaust the connection
    // pool and make the whole app lag. The frontend derives "has more" from
    // the returned page length and never reads this total, so an estimate is
    // fine. The exact count is computed AFTER the data fetch (below) only
    // when not searching.
    let total = 0;
    let didCount = false;
    if (!search) {
        try {
            // Try exact count with a short timeout for small result sets
            const countQuery = query.replace(/SELECT c\.channel_id as id.*?\n.*?FROM/s, 'SELECT COUNT(*) as total FROM');
            const countResult = await queryWithTimeout(countQuery, params, 2000);
            total = countResult.rows && countResult.rows[0] ? parseInt(countResult.rows[0].total) : 0;
            didCount = true;
        } catch (err) {
            // If count times out, estimate based on limit
            // This is acceptable for pagination UX - users don't need exact totals
            logger.debug('Using estimated count for pagination');
            total = limit * 100; // Estimate: assume up to 100 pages worth of data
            didCount = true;
        }
    }

    // Get paginated results
    // Skip ORDER BY when searching for better performance with large datasets
    // Users care more about finding matching results quickly than alphabetical order
    if (!search) {
        query += ` ORDER BY c.name`;
    }
    query += ` LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
    const offset = (page - 1) * limit;
    params.push(limit, offset);

    // A search within one account or category: same real timeout as above.
    const result = search ? await queryWithTimeout(query, params, SEARCH_TIMEOUT_MS) : await queryWithRetry(query, params);

    // Search path: estimate the total from how full this page came back,
    // rather than running the expensive COUNT(*) scan. If the page is full
    // there's at least one more page; otherwise this is the last page.
    if (!didCount) {
        total = offset + result.rows.length + (result.rows.length === limit ? limit : 0);
    }

    return {
        channels: result.rows,
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit)
        }
    };
}

async function getChannelById(channelId) {
    const query = 'SELECT * FROM iptv_channels WHERE channel_id = $1';
    const result = await queryWithRetry(query, [channelId]);
    return result.rows[0];
}

/**
 * Get alternate feeds for a channel across a user's active sources.
 * Used by FeedSelector to surface other providers that carry the
 * same channel so the user can pick a working stream when one fails.
 *
 * @param {number} userId        Owning user id (scopes the query).
 * @param {string} channelName   Channel name to match (case-insensitive).
 * @param {string} [tvgId]       Optional EPG channel id; widens the
 *                                match to include any source that
 *                                tags the channel with the same tvg_id.
 */
async function getAlternateFeeds(userId, channelName, tvgId = null) {
    if (!userId || !channelName) return [];

    const params = [userId, channelName];
    const tvgClause = tvgId
        ? (params.push(tvgId), 'OR c.tvg_id = $3')
        : '';

    const query = `
        SELECT
            c.id,
            c.channel_id,
            c.name,
            c.logo_url      AS logo,
            c.stream_url    AS url,
            c.group_title,
            c.tvg_id        AS epg_channel_id,
            s.id            AS source_id,
            s.name          AS source_name,
            s.type          AS source_type,
            p.priority,
            p.nickname      AS source_nickname,
            p.is_active
        FROM iptv_channels c
        JOIN iptv_sources s             ON c.source_id = s.id
        JOIN user_iptv_preferences p    ON s.id = p.source_id
        WHERE p.user_id = $1
          AND p.is_active = TRUE
          AND (LOWER(c.name) = LOWER($2) ${tvgClause})
        ORDER BY p.priority ASC, s.name ASC
    `;

    const result = await queryWithRetry(query, params);
    return result.rows.map((row) => ({
        id: row.id,
        channelId: row.channel_id,
        name: row.name,
        logo: row.logo,
        url: row.url,
        groupTitle: row.group_title,
        epgChannelId: row.epg_channel_id,
        source: {
            id: row.source_id,
            name: row.source_name,
            nickname: row.source_nickname || row.source_name,
            type: row.source_type,
            priority: row.priority,
            isActive: row.is_active === true
        }
    }));
}

module.exports = {
    getAllChannelsPageForUser,
    getChannelsForSession,
    getChannelById,
    getAlternateFeeds,
};
