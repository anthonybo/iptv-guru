// Finds the channel a live request asks for: its database row, else the session's channels.
const logger = require('../../config/logger');
const sessionStorage = require('../../utils/session');
const iptvDatabaseService = require('../../services/iptvDatabase');
const { findAccount, findAccountLoosely } = require('../../services/channelAccount');

/**
 * The channels to look in, or null when the 404 was already sent.
 */
async function loadChannels({ sessionId, channelId, sourceId, userId }, res) {
    let channels = [];

    // For streaming, first try to fetch ONLY the specific channel needed
    // This prevents timeout issues with sources that have 40k+ channels
    try {
        logger.debug(`Fetching specific channel ${channelId} from database for source ${sourceId}`);
        const account = sourceId || await findAccount({ channelId, sessionId, userId });
        const db = await iptvDatabaseService.connect();

        const channelRow = account && await new Promise((resolve, reject) => {
            db.get(`
                SELECT
                    c.channel_id as id,
                    c.name,
                    c.stream_url as url,
                    c.logo_url as logo,
                    c.group_title,
                    c.tvg_id,
                    c.source_type,
                    c.source_username,
                    c.source_password,
                    c.source_url,
                    c.source_mac
                FROM iptv_channels c
                JOIN iptv_sources s ON c.source_id = s.id
                WHERE c.channel_id = ?
                AND s.id = ?
                AND (s.session_id = ? OR s.user_id = ?)
            `, [channelId, account, sessionId, userId], (err, row) => {
                if (err) reject(err);
                else resolve(row);
            });
        });

        if (channelRow) {
            logger.debug(`Found channel ${channelId} directly from database`);
            channels = [{
                id: channelRow.id,
                tvgId: channelRow.tvg_id || channelRow.id,
                name: channelRow.name,
                groupTitle: channelRow.group_title || '',
                logo: channelRow.logo || '',
                url: channelRow.url,
                categories: [],
                source_type: channelRow.source_type,
                source_username: channelRow.source_username,
                source_password: channelRow.source_password,
                source_url: channelRow.source_url,
                source_mac: channelRow.source_mac
            }];
        }
    } catch (dbError) {
        logger.warn(`Error loading specific channel: ${dbError.message}`);
    }

    // Fallback, for an id that is a guide id or lacks its prefix: look through the account's channels.
    if (channels.length === 0) {
        try {
            const account = sourceId || await findAccountLoosely({ channelId, sessionId, userId });
            logger.debug(`Fetching channels from IPTV database for streaming session ${sessionId}${sourceId ? ` filtered by source ${sourceId}` : ''}`);
            const dbResult = account && await iptvDatabaseService.getChannelsForSession(sessionId, {
                page: 1,
                limit: 50000, // the largest accounts; every channel of every account would fill the memory
                userId: userId, // Pass userId for authenticated users - enables per-user channel queries
                sourceId: account
            });

            if (dbResult && dbResult.channels && dbResult.channels.length > 0) {
                logger.info(`Loaded ${dbResult.channels.length} channels from database for streaming`);

                // Transform channels to match expected format
                channels = dbResult.channels.map(ch => ({
                    id: ch.id,
                    tvgId: ch.tvg?.id || ch.id,
                    name: ch.name,
                    groupTitle: ch.group?.title || '',
                    logo: ch.logo || '',
                    url: ch.url,
                    categories: ch.categories || []
                }));
            }
        } catch (dbError) {
            logger.warn(`Error loading channels from database: ${dbError.message}, falling back to in-memory`);
        }
    }

    // Fall back to in-memory session storage if database didn't have channels
    if (channels.length === 0) {
        // In the streams process that memory is the main server's: let it answer.
        const { mainServer } = res.app?.locals || {};
        if (mainServer) { mainServer(res.req, res); return null; }
        logger.info(`Falling back to in-memory session storage for streaming`);
        const session = await sessionStorage.getSession(sessionId);

        // Check if session exists
        if (!session) {
            logger.error(`Session ${sessionId} not found in memory or database`);
            res.status(404).json({ error: 'Session not found' });
            return null;
        }

        // Get channels from session
        if (session.data && session.data.channels && session.data.channels.length > 0) {
            channels = session.data.channels;
            logger.info(`Using ${channels.length} channels from in-memory session`);
        } else {
            logger.error(`Session ${sessionId} has no channels in memory or database`);
            res.status(404).json({ error: 'No channels loaded for this session' });
            return null;
        }
    }

    return channels;
}

/** The channel by id, then tvg id, then with and without the 'channel_' prefix. */
function matchChannel(channels, channelId) {
    // Normalize channelId - either with or without 'channel_' prefix
    let normalizedChannelId = channelId;
    let channel;

    logger.debug(`Looking for channel with ID: "${channelId}" among ${channels.length} channels`);

    // Try multiple lookup strategies
    // 1. Try by ID first (most reliable)
    channel = channels.find(ch => ch.id === channelId);

    // 2. If not found, try by tvgId
    if (!channel) {
        channel = channels.find(ch => ch.tvgId === channelId);
    }

    // 3. If not found, try adding 'channel_' prefix
    if (!channel && !channelId.startsWith('channel_')) {
        normalizedChannelId = `channel_${channelId}`;
        channel = channels.find(ch => ch.id === normalizedChannelId || ch.tvgId === normalizedChannelId);
    }

    // 4. If still not found and has 'channel_' prefix, try without it
    if (!channel && channelId.startsWith('channel_')) {
        normalizedChannelId = channelId.replace(/^channel_/, '');
        channel = channels.find(ch => ch.id === normalizedChannelId || ch.tvgId === normalizedChannelId);
    }

    return { channel, normalizedChannelId };
}

module.exports = { loadChannels, matchChannel };
