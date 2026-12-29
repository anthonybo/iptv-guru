const pg = require('./postgresService');

/**
 * The account a channel is on, for a request that does not name one; null when none of the
 * session's or user's accounts has it. Asking iptv_channels for a channel id alone reads all of
 * its partitions: over 60 s for 3 million channels (2026-12-28).
 */
async function findAccount({ channelId, sessionId, userId }) {
    const { rows } = await pg.query('SELECT id, user_id FROM iptv_sources WHERE session_id = $1 OR user_id = $2 ORDER BY id', [sessionId, userId || null]);
    const lookIn = async (table, accounts) => {
        if (!accounts.length) return null;
        const r = await pg.query(`SELECT source_id FROM ${table} WHERE channel_id = $1 AND source_id = ANY($2::int[]) ORDER BY source_id LIMIT 1`,
            [channelId, accounts.map((a) => a.id)]);
        return r.rows[0]?.source_id ?? null;
    };
    // The search table has the channels of every account that belongs to a user.
    return await lookIn('iptv_channels_search', rows.filter((a) => a.user_id != null))
        ?? lookIn('iptv_channels', rows.filter((a) => a.user_id == null));
}

/** The same for an id that is not a channel id as stored: a guide id, or one with or without 'channel_'. */
async function findAccountLoosely({ channelId, sessionId, userId }) {
    const other = channelId.startsWith('channel_') ? channelId.slice(8) : `channel_${channelId}`;
    const byId = await findAccount({ channelId: other, sessionId, userId });
    if (byId || !userId) return byId;
    const r = await pg.query('SELECT source_id FROM iptv_channels_search WHERE user_id = $1 AND tvg_id = ANY($2::text[]) ORDER BY source_id LIMIT 1',
        [userId, [channelId, other]]);
    return r.rows[0]?.source_id ?? null;
}

module.exports = { findAccount, findAccountLoosely };
