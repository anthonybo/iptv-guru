const postgresService = require('../../../services/postgresService');

// ─── Candidate cursor ────────────────────────────────────────────
// Rank DISTINCT names (iptv_channel_names, migration 056) with the
// filters and sort the old single query used, then expand only the names
// the loop actually reaches into their per-account rows. The old query
// ran over iptv_channels_search directly, every per-account copy of every
// name, so a matchup with common words ("Penn", "Lions") seq-scanned the
// 819MB heap and sorted every match before LIMIT, past the 30s timeout
// once the table reached 2.9M rows. Measured on that query: 154,414
// pages touched before, 2,293 after, identical 200 rows. Work here grows with matching distinct names
// and with the rows handed to the loop, not with how many accounts
// duplicate the catalog.
//
// Order: (offline, score, carriers in turn, name), with a stable
// (source_id, channel_id) inside one name. The loop consumes exactly BATCH_SIZE positions per batch, so
// sequential takeRows() reproduces its LIMIT/OFFSET paging, including a
// caller-supplied searchOffset.

/** Returns takeRows(n): the next n distinct streams in rank order. */
function createCandidateCursor({ userId, nameQuery, excludeSourceIds, excludeChannelIds, client }) {
  const {
    channelConditions, nameExclusion, blacklistConditions, brandModeNoiseExclusion,
    offlineExpr, todayExpr, scoreExpr, carrierGroupExpr, baseQueryParams
  } = nameQuery;
  const NAME_PAGE = 500;
  const EXPAND_CHUNK = 100;
  let namesOffset = 0;
  let namesDone = false;
  const pendingNames = [];
  const rowBuffer = [];
  // Copies of one channel on one server are the same stream. They used to
  // fill the 200-row batches and be collapsed afterwards: Wild @ Oilers
  // tested 134 streams out of a 2,000-row budget. Drop them here, across
  // the whole search, so every batch position is a distinct stream.
  const seenStreamKeys = new Set();
  const streamKey = (r) => {
    let host = '';
    try { host = new URL(r.source_url || r.url).host.toLowerCase(); } catch { /* keep '' */ }
    return `${(r.name || '').toLowerCase().trim()}::${host}`;
  };

  const fetchNamePage = async () => {
    // Live before "(OFFLINE)", higher score first, and within one score the
    // carriers take turns (row number per carrier), so every carrier ESPN
    // named gets tried early instead of whichever sorts first by name.
    const { rows } = await postgresService.query(`
      SELECT name FROM (
        SELECT c.name, ${offlineExpr} AS off, ${todayExpr} AS td, ${scoreExpr} AS sc, ${carrierGroupExpr} AS carrier
        FROM iptv_channel_names c
        WHERE c.user_id = $1
          AND (${channelConditions})
          ${nameExclusion}
          ${brandModeNoiseExclusion}
          AND ${blacklistConditions}
      ) n
      ORDER BY off ASC, td DESC, sc DESC,
               ROW_NUMBER() OVER (PARTITION BY off, td, sc, carrier ORDER BY name), name
      LIMIT ${NAME_PAGE} OFFSET ${namesOffset}
    `, baseQueryParams);
    namesOffset += rows.length;
    if (rows.length < NAME_PAGE) namesDone = true;
    pendingNames.push(...rows.map((r) => r.name));
  };

  const expandNames = async (names) => {
    const params = [userId, names];
    const placeholders = (values) => values.map((v) => { params.push(v); return `$${params.length}`; }).join(', ');
    const sourceExclusion = excludeSourceIds.length > 0
      ? `AND s.id NOT IN (${placeholders(excludeSourceIds)})`
      : '';
    const channelExclusion = excludeChannelIds.length > 0
      ? `AND c.channel_id NOT IN (${placeholders(excludeChannelIds)})`
      : '';
    const { rows } = await postgresService.query(`
      SELECT
        c.channel_id as id,
        c.name,
        c.logo_url as logo,
        c.stream_url as url,
        c.tvg_id as epg_channel_id,
        c.group_title as category,
        s.id as source_id,
        s.name as source_name,
        s.type as source_type,
        s.url as source_url,
        s.username as source_username,
        s.password as source_password,
        s.mac_address as source_mac,
        s.event_refresh_at
      FROM iptv_channels_search c
      JOIN iptv_sources s ON c.source_id = s.id
      WHERE c.user_id = $1
        AND s.user_id = $1
        AND c.name = ANY($2::text[])
        AND octet_length(c.name) <= ${postgresService.CHANNEL_NAME_MAX_BYTES}
        ${sourceExclusion}
        ${channelExclusion}
    `, params);
    const rank = new Map(names.map((n, i) => [n, i]));
    return rows
      .sort((a, b) =>
        (rank.get(a.name) - rank.get(b.name)) ||
        // Among copies of one name, the account whose event listings were
        // refreshed most recently first: its slot is likeliest current.
        ((b.event_refresh_at ? new Date(b.event_refresh_at).getTime() : 0) - (a.event_refresh_at ? new Date(a.event_refresh_at).getTime() : 0)) ||
        (a.source_id - b.source_id) ||
        String(a.id).localeCompare(String(b.id)))
      .filter((r) => {
        const key = streamKey(r);
        if (seenStreamKeys.has(key)) return false;
        seenStreamKeys.add(key);
        return true;
      });
  };

  const takeRows = async (n) => {
    while (rowBuffer.length < n && !client.gone) {
      if (pendingNames.length === 0) {
        if (namesDone) break;
        await fetchNamePage();
        continue;
      }
      rowBuffer.push(...await expandNames(pendingNames.splice(0, EXPAND_CHUNK)));
    }
    return rowBuffer.splice(0, n);
  };

  return takeRows;
}

module.exports = { createCandidateCursor };
