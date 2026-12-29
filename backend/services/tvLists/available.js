/** The Guide's channels, as something to add to a list: how many feeds this list could use, and what is on. */
const pg = require('../postgresService');
const { getChannels, DEFAULT_MARKET } = require('../guideService');

async function available(list) {
  const channels = await getChannels(list.user_id, DEFAULT_MARKET);
  const [{ rows: onNow }, { rows: counts }] = await Promise.all([
    pg.query(`
      SELECT source_id || '|' || channel_id AS key, min(title) AS title FROM epg_guide_programs
       WHERE start_time <= now() AND stop_time > now() GROUP BY 1`),
    list.source_ids ? pg.query(`
      SELECT epg_source_id || '|' || epg_channel_id AS key, count(*)::int AS n
        FROM epg_guide_channels, jsonb_array_elements(feeds) f
       WHERE user_id = $1 AND (f->>'sourceId')::int = ANY($2::int[]) GROUP BY 1`, [list.user_id, list.source_ids]) : { rows: [] }
  ]);
  const now = new Map(onNow.map((r) => [r.key, r.title]));
  const usable = list.source_ids && new Map(counts.map((r) => [r.key, r.n]));
  return channels.map((c) => ({
    key: c.key, name: c.name, category: c.category, logo: c.logo,
    feed_count: usable ? usable.get(c.key) || 0 : c.feedCount, now: now.get(c.key) || null
  }));
}

module.exports = { available };
