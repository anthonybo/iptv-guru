/**
 * Writes the guide's links, rows and per-account feeds in one transaction, touching only what differs
 * from what is there: 0.7 s and 0.9 MB of log for a usual rebuild, against 53 MB for writing all 104k
 * links again (measured on test rows, 2026-12-29).
 */
const COLS = [['name', 'text'], ['category', 'text'], ['state', 'text'], ['places', 'text'], ['logo', 'text'], ['station_id', 'text'], ['feed_count', 'int'], ['feeds', 'jsonb']];

/** links: [{ epg, feed, method, score }]; guide: epg_guide_channels rows; carried: account → { channel: ids }, or null without that table (migration 087). */
async function write(db, userId, { links, guide, carried }) {
  await db.query('BEGIN');
  try {
    await db.query(`CREATE TEMP TABLE new_guide_links (epg_source_id text, epg_channel_id text, iptv_source_id int, iptv_channel_id text, method text, score real) ON COMMIT DROP`);
    for (let i = 0; i < links.length; i += 5000) {
      const part = links.slice(i, i + 5000);
      await db.query(
        `INSERT INTO new_guide_links SELECT * FROM unnest($2::text[], $3::text[], $4::int[], $5::text[], $6::text[], $7::real[]) AS t WHERE $1::int IS NOT NULL`,
        [userId, part.map((l) => l.epg.source_id), part.map((l) => l.epg.id), part.map((l) => l.feed.source_id),
          part.map((l) => l.feed.channel_id), part.map((l) => l.method), part.map((l) => l.score)]);
    }
    await db.query('ANALYZE new_guide_links');
    const same = `n.epg_source_id = l.epg_source_id AND n.epg_channel_id = l.epg_channel_id AND n.iptv_source_id = l.iptv_source_id
      AND n.iptv_channel_id = l.iptv_channel_id AND n.method = l.method AND n.score = l.score`;
    await db.query(`DELETE FROM epg_guide_links l WHERE user_id = $1 AND NOT EXISTS (SELECT 1 FROM new_guide_links n WHERE ${same})`, [userId]);
    await db.query(`INSERT INTO epg_guide_links (user_id, epg_source_id, epg_channel_id, iptv_source_id, iptv_channel_id, method, score)
      SELECT $1, n.* FROM new_guide_links n WHERE NOT EXISTS (SELECT 1 FROM epg_guide_links l WHERE l.user_id = $1 AND ${same}) ON CONFLICT DO NOTHING`, [userId]);

    const names = COLS.map(([c]) => c);
    const keys = [guide.map((g) => g.epg_source_id), guide.map((g) => g.epg_channel_id)];
    await db.query(
      `INSERT INTO epg_guide_channels AS g (user_id, epg_source_id, epg_channel_id, ${names.join(', ')})
       SELECT $1, * FROM unnest($2::text[], $3::text[], ${COLS.map(([, type], i) => `$${i + 4}::${type}[]`).join(', ')})
       ON CONFLICT (user_id, epg_source_id, epg_channel_id) DO UPDATE SET ${names.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, updated_at = now()
       WHERE (${names.map((c) => `g.${c}`).join(', ')}) IS DISTINCT FROM (${names.map((c) => `EXCLUDED.${c}`).join(', ')})`,
      [userId, ...keys, ...names.map((c) => guide.map((g) => g[c]))]);
    await db.query(`DELETE FROM epg_guide_channels g WHERE user_id = $1
      AND NOT EXISTS (SELECT 1 FROM unnest($2::text[], $3::text[]) AS n(s, c) WHERE n.s = g.epg_source_id AND n.c = g.epg_channel_id)`, [userId, ...keys]);

    if (carried) {
      const ids = [...carried.keys()];
      await db.query(`INSERT INTO epg_guide_account_feeds AS a (user_id, iptv_source_id, feeds) SELECT $1, * FROM unnest($2::int[], $3::jsonb[])
        ON CONFLICT (user_id, iptv_source_id) DO UPDATE SET feeds = EXCLUDED.feeds WHERE a.feeds IS DISTINCT FROM EXCLUDED.feeds`,
      [userId, ids, [...carried.values()].map((f) => JSON.stringify(f))]);
      await db.query('DELETE FROM epg_guide_account_feeds WHERE user_id = $1 AND NOT (iptv_source_id = ANY($2::int[]))', [userId, ids]);
    }
    await db.query('COMMIT');
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

module.exports = { write };
