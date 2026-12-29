const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const { getMatchedChannelRows, liveCategoryNames } = require('../../services/epgMatchService');
const { validateCredentials } = require('./credentials');

/**
 * GET /api/xtream/player_api.php
 * Xtream-compatible endpoint for player API info
 */
async function playerApi(req, res) {
  const { username, password, action } = req.query;

  if (!username || !password) {
    logger.error('Missing credentials for XTREAM player API');
    return res.status(400).json({ error: 'Missing username or password' });
  }

  const credential = await validateCredentials(username, password);

  if (!credential) {
    logger.error('Invalid credentials for XTREAM player API', { username });
    return res.status(403).json({ error: 'Invalid credentials' });
  }

  logger.debug('Serving XTREAM player API', { username, action, channelCount: credential.channel_count });

  // Handle different actions
  if (action === 'get_live_categories') {
    // Return categories for the channels
    const categories = liveCategoryNames(await getMatchedChannelRows(credential.user_id))
      .map((group_title) => ({ group_title }));

    // Format categories for XTREAM API
    const formattedCategories = categories.map((cat, index) => ({
      category_id: String(index + 1),
      category_name: cat.group_title || 'Uncategorized',
      parent_id: 0
    }));

    // Add "All" category at the beginning
    formattedCategories.unshift({
      category_id: "0",
      category_name: "All",
      parent_id: 0
    });

    return res.json(formattedCategories);
  }

  if (action === 'get_live_streams') {
    // Return channel list from PostgreSQL
    const categoryId = req.query.category_id;
    // stream_id is the channel's position in the full list, filtered or not:
    // the live-stream endpoint maps it back through the same list. Category
    // ids are positions in the same sorted list get_live_categories returns.
    const rows = await getMatchedChannelRows(credential.user_id);
    const categoryIds = new Map(liveCategoryNames(rows).map((name, i) => [name, String(i + 1)]));
    const wanted = categoryId && categoryId !== '0'
      ? [...categoryIds].find(([, id]) => id === String(categoryId))
      : null;

    // Format channels for XTREAM API
    const formattedChannels = rows.map((ch, index) => ({
      num: index + 1,
      name: ch.name,
      stream_type: "live",
      stream_id: index + 1,
      stream_icon: ch.logo_url || '',
      epg_channel_id: ch.epg_channel_id || '',
      added: credential.created_at,
      category_id: categoryIds.get(ch.group_title || null) || '1',
      custom_sid: "",
      tv_archive: 0,
      direct_source: "",
      tv_archive_duration: 0,
      // Store the actual channel ID for streaming
      channel_id: ch.iptv_channel_id
    })).filter((ch, index) => !wanted || (rows[index].group_title || null) === wanted[0]);

    return res.json(formattedChannels);
  }

  if (action === 'get_short_epg' || action === 'get_simple_data_table') {
    // Return EPG data for channels
    const { stream_id, limit } = req.query;
    logger.debug(`EPG request: action=${action}, stream_id=${stream_id || 'all'}, limit=${limit || 100}`);
    // Get the channel(s) to fetch EPG for (stream_id: position in the playlist)
    const rows = await getMatchedChannelRows(credential.user_id);
    let channels = [];

    if (stream_id) {
      const channel = rows[parseInt(stream_id) - 1];
      if (channel && channel.epg_channel_id) {
        channels = [channel];
      }
    } else {
      channels = rows.filter((ch) => ch.epg_channel_id);
    }

    // EPG data now comes from Postgres (epg_programs), not the legacy
    // sqlite epg.db. start_time/stop_time are real timestamps in PG;
    // we format them back to the XMLTV string shape (YYYYMMDDHHMMSS)
    // the downstream formatter already expects, so nothing below
    // changes. NOW() filter replaces the old substr(stop,...) string
    // comparison.
    const epgChannelIds = channels.map(ch => ch.epg_channel_id).filter(Boolean);

    if (epgChannelIds.length === 0) {
      return res.json({ epg_listings: [] });
    }

    const programLimit = limit ? parseInt(limit) : 100;

    let programs = [];
    try {
      // epg_programs is LIST-partitioned by source_id across 100+
      // partitions. A channel_id-only filter can't prune them, so the
      // planner fans out across every partition — cheap when warm but
      // a multi-second cold-start (it touches all partitions' index
      // pages). Resolve the channels' source_id(s) first so we can add
      // a source_id predicate that prunes the scan to the one or few
      // partitions that actually hold these channels' programs.
      const srcRes = await postgresService.query(
        `SELECT DISTINCT source_id FROM epg_channels WHERE id = ANY($1::text[])`,
        [epgChannelIds]
      );
      const sourceIds = srcRes.rows.map(r => r.source_id).filter(Boolean);

      const params = [epgChannelIds, programLimit];
      let sourceClause = '';
      if (sourceIds.length > 0) {
        params.push(sourceIds);
        sourceClause = `AND source_id = ANY($${params.length}::text[])`;
      }

      const result = await postgresService.query(`
        SELECT channel_id,
               title,
               to_char(start_time, 'YYYYMMDDHH24MISS') AS start,
               to_char(stop_time,  'YYYYMMDDHH24MISS') AS stop,
               description
          FROM epg_programs
         WHERE channel_id = ANY($1::text[])
           ${sourceClause}
           AND stop_time >= (NOW() AT TIME ZONE 'UTC')
         ORDER BY channel_id, start_time
         LIMIT $2
      `, params);
      programs = result.rows || [];
    } catch (err) {
      logger.error(`Error fetching EPG data from Postgres: ${err.message}`);
      programs = [];
    }

    // Format EPG data for XTREAM API
    const epgListings = {};

    logger.debug(`Found ${programs.length} EPG programs for XTREAM API`);

    programs.forEach(prog => {
      if (!epgListings[prog.channel_id]) {
        epgListings[prog.channel_id] = [];
      }

      // Extract timestamp without timezone (format: "YYYYMMDDHHmmss +ZZZZ" or "YYYYMMDDHHmmss -ZZZZ")
      const startStr = prog.start.split(' ')[0]; // Remove timezone part
      const stopStr = prog.stop.split(' ')[0];

      // Convert XMLTV timestamp format (YYYYMMDDHHmmss) to ISO format
      const startTimestamp = startStr.replace(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:$6Z');
      const stopTimestamp = stopStr.replace(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:$6Z');

      epgListings[prog.channel_id].push({
        id: `${prog.channel_id}_${startStr}`,
        epg_id: prog.channel_id,
        title: prog.title || 'Unknown',
        lang: 'en',
        start: startStr,
        end: stopStr,
        description: prog.description || '',
        channel_id: prog.channel_id,
        start_timestamp: Math.floor(new Date(startTimestamp).getTime() / 1000),
        stop_timestamp: Math.floor(new Date(stopTimestamp).getTime() / 1000)
      });
    });

    return res.json({ epg_listings: epgListings });
  }

  // Default response - return user and server info
  const response = {
    user_info: {
      username: credential.username,
      password: credential.password,
      message: "Success",
      auth: 1,
      status: "Active",
      exp_date: null, // Unlimited
      is_trial: "0",
      active_cons: "1",
      max_connections: "3",
      created_at: credential.created_at,
      allowed_output_formats: ["m3u8", "ts"]
    },
    server_info: {
      url: `${req.protocol}://${req.get('host')}/api/xtream`,
      port: "80",
      https_port: "443",
      server_protocol: req.protocol,
      rtmp_port: "1935",
      timestamp_now: Math.floor(Date.now() / 1000),
      time_now: new Date().toISOString(),
      timezone: "UTC"
    }
  };

  res.json(response);
}

module.exports = playerApi;
