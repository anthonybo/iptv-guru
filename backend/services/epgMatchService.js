/**
 * EPG Match Service
 * Handles EPG channel matching, dummy EPG generation, and LIVE prefix logic
 */

const logger = require('../utils/logger');
const postgresService = require('./postgresService');
const epgDatabaseService = require('./epgDatabaseService');
const liveEventsService = require('./liveEventsService');
const { getChannelById } = require('./epgQueryService');

/**
 * Generate dummy EPG programs for a channel (7 days of 3-hour blocks)
 */
const generateDummyEpgPrograms = async (channelName, enableLivePrefix = false, autoDetectLive = false) => {
  const programs = [];
  const now = new Date();
  const nowTimestamp = now.getTime();

  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour += 3) {
      const startDate = new Date(now);
      startDate.setDate(startDate.getDate() + day);
      startDate.setHours(hour, 0, 0, 0);

      const stopDate = new Date(startDate);
      stopDate.setHours(stopDate.getHours() + 3);

      const blockStartTime = startDate.getTime();
      const blockStopTime = stopDate.getTime();
      const isCurrentlyAiring = nowTimestamp >= blockStartTime && nowTimestamp < blockStopTime;

      // Check if channel name matches any currently live event in database
      let isLiveEvent = false;
      if (isCurrentlyAiring && autoDetectLive && channelName) {
        isLiveEvent = await liveEventsService.isProgramLive(channelName);
      }

      // Add LIVE prefix if: currently airing AND (per-channel setting OR matches live event in database)
      const shouldAddLivePrefix = isCurrentlyAiring && (enableLivePrefix || isLiveEvent);

      const title = shouldAddLivePrefix
        ? `ʟɪᴠᴇ ${channelName}`
        : channelName;

      programs.push({
        id: `dummy_${channelName}_${day}_${hour}`,
        title: title,
        description: `Streaming on ${channelName}`,
        start: startDate.toISOString(),
        stop: stopDate.toISOString()
      });
    }
  }

  return programs;
};

/**
 * Add LIVE prefix to program title if applicable
 */
const addLivePrefixIfNeeded = async (program, enableLivePrefix, autoDetectLive) => {
  const nowTimestamp = Date.now();
  const startTime = new Date(program.start).getTime();
  const stopTime = new Date(program.stop).getTime();
  const isCurrentlyAiring = nowTimestamp >= startTime && nowTimestamp < stopTime;

  // Check if program matches a currently live event in database
  let isLiveEvent = false;
  if (isCurrentlyAiring && autoDetectLive && program.title) {
    isLiveEvent = await liveEventsService.isProgramLive(program.title);
  }

  // Add LIVE prefix if: currently airing AND (per-channel setting OR matches live event in database)
  const shouldAddLivePrefix = isCurrentlyAiring && (enableLivePrefix || isLiveEvent);

  return shouldAddLivePrefix
    ? `ʟɪᴠᴇ ${program.title || 'Unknown'}`
    : program.title;
};

/**
 * Get all matched channels with EPG programs for a user
 */
/**
 * A user's matched channels, one row per match, each from the match's own
 * account, sorted by channel name (then match id) so every caller numbers them
 * the same way: the published Xtream playlist's stream_id is a position in
 * this list.
 *
 * Never a join of epg_matches to the partitioned iptv_channels on channel_id:
 * channel_id repeats across accounts (xtream_419320 is a different channel on
 * every provider), so that join pulled other accounts' channels into the
 * playlist, and with no source to prune on it probed all ~216 partitions per
 * match (30 s timeouts on 2026-10-27). Instead: resolve each match's source on
 * iptv_channels_search, keyed (source_id, channel_id), then read exactly those
 * rows from iptv_channels with the sources as values, so only their partitions
 * are opened.
 */
const getMatchedChannelRows = async (userId) => {
  const { rows: hits } = await postgresService.query(`
    SELECT m.id AS match_id, m.iptv_channel_id, m.epg_channel_id, m.use_dummy_epg,
           m.created_at AS match_created_at, hit.source_id
      FROM epg_matches m
      JOIN LATERAL (
        SELECT cs.source_id FROM iptv_channels_search cs
         WHERE cs.channel_id = m.iptv_channel_id
           AND cs.source_id = ANY(CASE WHEN m.iptv_source_id IS NOT NULL THEN ARRAY[m.iptv_source_id]
                 ELSE ARRAY(SELECT id FROM iptv_sources WHERE user_id = $1) END)
         LIMIT 1
      ) hit ON true
     WHERE m.user_id = $1
  `, [userId]);
  if (hits.length === 0) return [];

  const { rows: channels } = await postgresService.query(`
    SELECT c.id, c.channel_id, c.source_id, c.name, c.logo_url, c.stream_url, c.group_title, c.tvg_id,
           c.enable_live_prefix, c.source_type, c.source_username, c.source_password, c.source_mac,
           s.name AS src_name, s.url AS src_url, s.username AS src_username, s.password AS src_password,
           s.type AS src_type, s.auto_detect_live
      FROM iptv_channels c
      JOIN iptv_sources s ON s.id = c.source_id
     WHERE c.source_id = ANY($1::int[]) AND c.channel_id = ANY($2::text[])
  `, [[...new Set(hits.map((h) => h.source_id))], [...new Set(hits.map((h) => h.iptv_channel_id))]]);
  const byKey = new Map(channels.map((c) => [`${c.source_id}|${c.channel_id}`, c]));

  return hits
    .map((h) => {
      const c = byKey.get(`${h.source_id}|${h.iptv_channel_id}`);
      return c ? { ...c, ...h, use_dummy_epg: Boolean(h.use_dummy_epg) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => (a.name || '').localeCompare(b.name || '') || a.match_id - b.match_id);
};

/**
 * Programs from the last 12 hours on for matches with real EPG, one row per
 * (match, program), ordered by IPTV channel id then start: two matches may
 * share one guide channel and each gets its programs. The guide channels'
 * sources go in as values, so only their partitions of epg_programs are read.
 */
// epg_programs keeps UTC in columns without a time zone. Unconverted, the driver reads them as this
// computer's local time, and NOW() is compared as local time too.
const getRecentProgramsForMatches = async (matchRows) => {
  const real = matchRows.filter((ch) => !ch.use_dummy_epg && ch.epg_channel_id);
  const guideIds = [...new Set(real.map((ch) => ch.epg_channel_id))];
  if (guideIds.length === 0) return [];
  const srcRes = await postgresService.query(
    'SELECT DISTINCT source_id FROM epg_channels WHERE id = ANY($1::text[])', [guideIds]);
  const sourceIds = srcRes.rows.map((r) => r.source_id).filter(Boolean);
  const programs = await postgresService.query(`
    SELECT channel_id, title, description, categories,
           start_time AT TIME ZONE 'UTC' AS start_time, stop_time AT TIME ZONE 'UTC' AS stop_time
      FROM epg_programs
     WHERE channel_id = ANY($1::text[])
       ${sourceIds.length ? 'AND source_id = ANY($2::text[])' : ''}
       AND stop_time >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '12 hours'
     ORDER BY channel_id, epg_programs.start_time
  `, sourceIds.length ? [guideIds, sourceIds] : [guideIds]);
  const byGuideId = new Map();
  for (const p of programs.rows) {
    if (!byGuideId.has(p.channel_id)) byGuideId.set(p.channel_id, []);
    byGuideId.get(p.channel_id).push(p);
  }
  return [...real]
    .sort((a, b) => a.iptv_channel_id.localeCompare(b.iptv_channel_id))
    .flatMap((ch) => (byGuideId.get(ch.epg_channel_id) || []).map((p) => ({
      iptv_channel_id: ch.iptv_channel_id,
      epg_channel_id: ch.epg_channel_id,
      channel_name: ch.name,
      logo_url: ch.logo_url,
      title: p.title,
      description: p.description,
      start_time: p.start_time,
      stop_time: p.stop_time,
      categories: p.categories
    })));
};

/** The playlist's categories: its distinct group titles, sorted, with ungrouped channels last. */
const liveCategoryNames = (rows) => {
  const named = [...new Set(rows.map((r) => r.group_title).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return rows.some((r) => !r.group_title) ? [...named, null] : named;
};

const getMatchedChannelsWithPrograms = async (userId) => {
  try {
    if (!userId) {
      throw new Error('User ID is required');
    }

    logger.info(`Getting matched channels with programs for user ${userId}`);

    // OPTIMIZATION: Single query to get all matched channels with full IPTV and source info
    const query = `
      SELECT
        m.iptv_channel_id,
        m.epg_channel_id,
        m.use_dummy_epg,
        m.created_at as match_created_at,
        c.channel_id,
        c.name as iptv_channel_name,
        c.logo_url as logo,
        c.stream_url as url,
        c.group_title,
        c.tvg_id as epg_channel_id_from_channel,
        c.source_id as iptv_source_id,
        s.auto_detect_live,
        s.type as source_type,
        s.url as source_url,
        CASE WHEN s.name LIKE 'Legacy IPTV Source%' THEN s.url ELSE s.name END as source_name,
        p.nickname as source_nickname
      FROM epg_matches m
      -- channel_id repeats across sources (xtream_891 is MLB Network on one
      -- account and a Bangladeshi channel on another): use the match's own
      -- source, else one of this user's sources, and never more than one row.
      -- iptv_channels_search, not the partitioned iptv_channels: it is keyed by
      -- (source_id, channel_id); the partitioned table has no channel_id index
      -- and this lookup took 70s there.
      LEFT JOIN LATERAL (
        SELECT * FROM iptv_channels_search c
         WHERE c.channel_id = m.iptv_channel_id
           AND c.source_id = ANY(CASE WHEN m.iptv_source_id IS NOT NULL THEN ARRAY[m.iptv_source_id]
                 ELSE ARRAY(SELECT id FROM iptv_sources WHERE user_id = $1) END)
         LIMIT 1
      ) c ON true
      LEFT JOIN iptv_sources s ON c.source_id = s.id
      LEFT JOIN user_iptv_preferences p ON p.user_id = $1 AND p.source_id = s.id
      WHERE m.user_id = $1
      ORDER BY c.name
    `;

    const result = await postgresService.query(query, [userId]);
    const dbMatches = result.rows;

    // The LIVE-prefix flag lives only on iptv_channels; one pruned lookup per
    // matched feed (a few ms each) instead of joining every partition.
    for (const m of dbMatches) {
      if (!m.iptv_source_id || !m.channel_id) continue;
      const flag = await postgresService.query(
        'SELECT enable_live_prefix FROM iptv_channels WHERE source_id = $1 AND channel_id = $2 LIMIT 1',
        [m.iptv_source_id, m.channel_id]);
      m.enable_live_prefix = flag.rows[0]?.enable_live_prefix || false;
    }

    if (dbMatches.length === 0) {
      return {
        success: true,
        channels: [],
        count: 0,
        message: 'No matched channels found'
      };
    }

    // Extract unique EPG channel IDs for batch fetch
    const epgChannelIds = [...new Set(dbMatches.map(m => m.epg_channel_id).filter(Boolean))];

    // OPTIMIZATION: Batch fetch EPG channel info
    const epgChannelsMap = new Map();
    if (epgChannelIds.length > 0) {
      const epgChannelsResult = await postgresService.query(`
        SELECT
          ec.id,
          ec.name,
          ec.icon,
          ec.source_id,
          es.name as source_name
        FROM epg_channels ec
        LEFT JOIN epg_sources es ON ec.source_id = es.id
        WHERE ec.id = ANY($1)
      `, [epgChannelIds]);

      epgChannelsResult.rows.forEach(row => {
        epgChannelsMap.set(row.id, row);
      });
    }

    // OPTIMIZATION: Batch fetch programs for all non-dummy channels
    const now = new Date();
    const startTime = new Date(now.getTime() - 12 * 60 * 60 * 1000);
    const endTime = new Date(now.getTime() + 48 * 60 * 60 * 1000);

    const nonDummyEpgIds = dbMatches
      .filter(m => !m.use_dummy_epg && m.epg_channel_id)
      .map(m => m.epg_channel_id);

    const programsMap = new Map();
    if (nonDummyEpgIds.length > 0) {
      const programsResult = await postgresService.query(`
        SELECT
          channel_id,
          title,
          description,
          start_time AT TIME ZONE 'UTC' AS start_time,
          stop_time AT TIME ZONE 'UTC' AS stop_time
        FROM epg_programs
        WHERE channel_id = ANY($1)
        AND source_id = ANY($4)
        AND stop_time >= ($2::timestamptz AT TIME ZONE 'UTC')
        AND start_time <= ($3::timestamptz AT TIME ZONE 'UTC')
        ORDER BY channel_id, epg_programs.start_time
      `, [nonDummyEpgIds, startTime, endTime,
          // Only the sources that have these channels: lets Postgres skip the
          // other partitions instead of probing all of them (2.3s → ms).
          [...new Set([...epgChannelsMap.values()].map(c => c.source_id))]]);

      // Group programs by channel_id
      programsResult.rows.forEach(row => {
        if (!programsMap.has(row.channel_id)) {
          programsMap.set(row.channel_id, []);
        }
        programsMap.get(row.channel_id).push({
          title: row.title,
          description: row.description,
          start: row.start_time,
          stop: row.stop_time
        });
      });
    }

    // Process each matched channel
    const channelsWithEpg = [];
    const feedlessEpgIds = new Set();

    for (const match of dbMatches) {
      try {
        const epgChannelId = match.epg_channel_id;
        const iptvChannelId = match.iptv_channel_id;

        // A match whose IPTV channel no longer exists in any of the user's
        // accounts: a dummy one has nothing left to show (no name, no feed),
        // and several such matches to one EPG channel are one row, not many.
        if (!match.channel_id) {
          if (match.use_dummy_epg) continue;
          if (feedlessEpgIds.has(epgChannelId)) continue;
          feedlessEpgIds.add(epgChannelId);
        }

        if (!epgChannelId) {
          logger.warn(`No EPG ID found for channel ${iptvChannelId}`);
          continue;
        }

        // Build source info from joined data
        let iptvSourceInfo = null;
        if (match.iptv_source_id) {
          // Determine display name with fallback logic
          let displayName = match.source_nickname || match.source_name;

          if (!displayName || displayName.startsWith('session_') || displayName === 'null') {
            if (match.url) {
              try {
                const urlObj = new URL(match.url);
                displayName = `${urlObj.protocol}//${urlObj.host}`;
              } catch (urlError) {
                displayName = match.source_url || `Source ${match.iptv_source_id}`;
              }
            } else {
              displayName = match.source_url || `Source ${match.iptv_source_id}`;
            }
          }

          iptvSourceInfo = {
            id: match.iptv_source_id,
            name: displayName,
            type: match.source_type
          };
        }

        // Get EPG channel info from batch-fetched map
        const channelInfo = epgChannelsMap.get(epgChannelId);

        let formattedPrograms = [];

        // Handle dummy EPG channels
        // These columns are booleans in Postgres; `=== 1` never matched, so
        // dummy-EPG channels were silently dropped from the guide.
        if (match.use_dummy_epg) {
          formattedPrograms = await generateDummyEpgPrograms(
            match.iptv_channel_name,
            !!match.enable_live_prefix,
            !!match.auto_detect_live
          );
        } else {
          // Get programs from batch-fetched map
          const programs = programsMap.get(epgChannelId) || [];

          if (programs.length === 0 && !channelInfo) {
            logger.warn(`No EPG data found for channel ${epgChannelId}`);
            continue;
          }

          // Add LIVE prefix if needed
          const nowTimestamp = Date.now();
          formattedPrograms = programs.map(p => {
            const startTime = new Date(p.start).getTime();
            const stopTime = new Date(p.stop).getTime();
            const isCurrentlyAiring = nowTimestamp >= startTime && nowTimestamp < stopTime;

            // Simple LIVE prefix logic (without async database check for performance)
            const shouldAddLivePrefix = isCurrentlyAiring && !!match.enable_live_prefix;

            return {
              id: `${epgChannelId}_${startTime}`,
              title: shouldAddLivePrefix ? `ʟɪᴠᴇ ${p.title}` : p.title,
              description: p.description,
              start: p.start,
              stop: p.stop
            };
          });
        }

        channelsWithEpg.push({
          id: iptvChannelId,
          name: match.iptv_channel_name || channelInfo?.name || 'Unknown',
          logo: match.logo || channelInfo?.icon || null,
          url: (match.url || '').trim(),
          group: {
            title: match.group_title || ''
          },
          tvg: {
            id: match.epg_channel_id_from_channel || epgChannelId
          },
          epgId: epgChannelId,
          epgSource: channelInfo?.source_name || (match.use_dummy_epg ? 'Dummy EPG' : 'Unknown'),
          iptvSource: iptvSourceInfo,
          programs: formattedPrograms,
          enableLivePrefix: match.enable_live_prefix,
          sourceAutoDetectLive: match.auto_detect_live
        });
      } catch (channelError) {
        logger.error(`Error processing channel ${match.iptv_channel_id}: ${channelError.message}`);
      }
    }

    // Sort channels by name
    channelsWithEpg.sort((a, b) => a.name.localeCompare(b.name));

    logger.info(`Returning ${channelsWithEpg.length} channels with programs for user ${userId}`);

    return {
      success: true,
      channels: channelsWithEpg,
      count: channelsWithEpg.length,
      message: `Found ${channelsWithEpg.length} channels with EPG data`
    };
  } catch (error) {
    logger.error(`Error getting matched channels: ${error.message}`);
    throw error;
  }
};

/**
 * Save an EPG match to the database
 */
const saveMatch = async (sessionId, userId, iptvChannelId, epgChannelId, useDummyEpg = false, iptvSourceId = null) => {
  try {
    // The channel's own account: channel_id repeats across accounts, so without it every lookup
    // has to search all of them.
    const given = iptvSourceId !== null && iptvSourceId !== '' && Number.isInteger(Number(iptvSourceId)) ? Number(iptvSourceId) : null;

    // Together, so a failed insert doesn't leave the channel without its old match.
    await postgresService.transaction(async (client) => {
      let known = null;
      if (userId) {
        const old = await client.query(`
          DELETE FROM epg_matches WHERE user_id = $1 AND iptv_channel_id = $2 RETURNING iptv_source_id
        `, [userId, iptvChannelId]);
        known = old.rows.find((r) => r.iptv_source_id != null)?.iptv_source_id ?? null;
      }
      await client.query(`
        INSERT INTO epg_matches
        (session_id, user_id, iptv_channel_id, epg_channel_id, use_dummy_epg, iptv_source_id, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
        ON CONFLICT (session_id, iptv_channel_id) DO UPDATE SET
          user_id = EXCLUDED.user_id,
          epg_channel_id = EXCLUDED.epg_channel_id,
          use_dummy_epg = EXCLUDED.use_dummy_epg,
          iptv_source_id = COALESCE(EXCLUDED.iptv_source_id, epg_matches.iptv_source_id),
          updated_at = CURRENT_TIMESTAMP
      `, [sessionId, userId || null, iptvChannelId, epgChannelId, useDummyEpg ? 1 : 0, given ?? known]);
    });

    logger.info(`Saved match to database: ${iptvChannelId} -> ${epgChannelId}${userId ? ` (user ${userId})` : ''}`);
    return { success: true };
  } catch (error) {
    logger.error(`Failed to save match to database: ${error.message}`);
    throw error;
  }
};

/**
 * Delete a match from the database
 */
const deleteMatch = async (sessionId, userId, iptvChannelId) => {
  try {
    let query, params;
    if (userId) {
      // Delete for authenticated user (across all sessions)
      query = 'DELETE FROM epg_matches WHERE user_id = $1 AND iptv_channel_id = $2';
      params = [userId, iptvChannelId];
    } else {
      // Delete for session only
      query = 'DELETE FROM epg_matches WHERE session_id = $1 AND iptv_channel_id = $2';
      params = [sessionId, iptvChannelId];
    }

    await postgresService.query(query, params);
    logger.info(`Deleted match for channel ${iptvChannelId}${userId ? ` (user ${userId})` : ''}`);
    return { success: true };
  } catch (error) {
    logger.error(`Error deleting match: ${error.message}`);
    throw error;
  }
};

module.exports = {
  generateDummyEpgPrograms,
  addLivePrefixIfNeeded,
  getMatchedChannelsWithPrograms,
  saveMatch,
  getMatchedChannelRows,
  getRecentProgramsForMatches,
  liveCategoryNames,
  deleteMatch
};
