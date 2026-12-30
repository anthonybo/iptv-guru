/**
 * epg_guide_programs (migration 065): listings for guide channels only, from
 * 3 hours ago to COPY_HOURS ahead, copied out of epg_programs so the guide reads a
 * small table that stays in memory (16.5s cold → milliseconds).
 *
 * Copied source by source (migration 092), and only when a source was loaded, its guide
 * channels changed, or the copy runs out in under NEED_HOURS. Copying all of it after every
 * load took 14 to 543 s for the same rows: as long as reading them back from the disk took.
 */
const COPY_HOURS = 60;
const NEED_HOURS = 48; // the guide shows two days
const COLS = ['source_id', 'channel_id', 'start_time', 'stop_time', 'title', 'sub_title', 'episode', 'description', 'categories', 'icon', 'is_new', 'is_live', 'is_premiere'];
const GUIDE = `SELECT epg_source_id AS source_id, md5(string_agg(DISTINCT epg_channel_id, ',' ORDER BY epg_channel_id)) AS hash,
  array_agg(DISTINCT epg_channel_id) AS ids FROM epg_guide_channels GROUP BY 1`;

/** Sources to copy again: `loaded` ones the guide uses, and those whose copy is out of date or no longer used. */
async function staleSources(db, loaded = []) {
  const { rows } = await db.query(`
    SELECT COALESCE(g.source_id, c.source_id) AS id FROM (${GUIDE}) g FULL JOIN epg_guide_copy_state c ON c.source_id = g.source_id
     WHERE g.hash IS DISTINCT FROM c.channels_hash OR c.copied_to < now() + interval '${NEED_HOURS} hours'
        OR (g.source_id IS NOT NULL AND g.source_id = ANY($1)) ORDER BY 1`, [loaded]);
  return rows.map((r) => r.id);
}

/** Makes one source's part of the copy current, writing only what differs, in one transaction. */
async function copySource(db, id, { hash = null, ids = [] } = {}) {
  await db.query('BEGIN');
  try {
    if (!ids.length) { // the guide has no channel from it any more
      const gone = await db.query('DELETE FROM epg_guide_programs WHERE source_id = $1', [id]);
      await db.query('DELETE FROM epg_guide_copy_state WHERE source_id = $1', [id]);
      await db.query('COMMIT');
      return { added: 0, removed: gone.rowCount };
    }
    await db.query('CREATE TEMP TABLE new_guide_programs (LIKE epg_guide_programs) ON COMMIT DROP');
    // epg_programs holds UTC in timestamp-without-time-zone columns.
    const { rowCount } = await db.query(`
      INSERT INTO new_guide_programs (${COLS.join(', ')})
      SELECT DISTINCT ON (channel_id, start_time)
             source_id, channel_id, start_time AT TIME ZONE 'UTC', stop_time AT TIME ZONE 'UTC',
             title, sub_title, episode, description, categories, icon, is_new, is_live, is_premiere
        FROM epg_programs
       WHERE source_id = $1 AND channel_id = ANY($2)
         AND stop_time > (NOW() AT TIME ZONE 'UTC') - interval '3 hours'
         AND start_time < (NOW() AT TIME ZONE 'UTC') + interval '${COPY_HOURS} hours'
       ORDER BY channel_id, start_time`, [id, ids]);
    // On 2026-10-30 the guide was emptied by copying from a source that had nothing.
    if (!rowCount && (await db.query('SELECT 1 FROM epg_guide_programs WHERE source_id = $1 AND stop_time > now() LIMIT 1', [id])).rowCount) {
      await db.query('ROLLBACK');
      return { added: 0, removed: 0, kept: true };
    }
    await db.query('ANALYZE new_guide_programs');
    const same = (a, b) => `(${COLS.slice(3).map((c) => `${a}.${c}`).join(', ')}) IS NOT DISTINCT FROM (${COLS.slice(3).map((c) => `${b}.${c}`).join(', ')})`;
    const gone = await db.query(`DELETE FROM epg_guide_programs p WHERE source_id = $1 AND NOT EXISTS (
      SELECT 1 FROM new_guide_programs n WHERE n.channel_id = p.channel_id AND n.start_time = p.start_time AND ${same('n', 'p')})`, [id]);
    const added = await db.query(`INSERT INTO epg_guide_programs (${COLS.join(', ')}) SELECT ${COLS.map((c) => `n.${c}`).join(', ')} FROM new_guide_programs n
      WHERE NOT EXISTS (SELECT 1 FROM epg_guide_programs p WHERE p.source_id = $1 AND p.channel_id = n.channel_id AND p.start_time = n.start_time)`, [id]);
    await db.query(`INSERT INTO epg_guide_copy_state (source_id, copied_to, channels_hash) VALUES ($1, now() + interval '${COPY_HOURS} hours', $2)
      ON CONFLICT (source_id) DO UPDATE SET copied_to = EXCLUDED.copied_to, channels_hash = EXCLUDED.channels_hash`, [id, hash]);
    await db.query('COMMIT');
    return { added: added.rowCount, removed: gone.rowCount };
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

/** Copies those sources again; without a list, all of them. rows and channels: what the whole copy has now. */
async function refreshGuidePrograms(db, sources = null) {
  const t = Date.now();
  const guide = new Map((await db.query(GUIDE)).rows.map((g) => [g.source_id, g]));
  const out = { added: 0, removed: 0, kept: [] };
  for (const id of sources || new Set([...guide.keys(), ...(await db.query('SELECT source_id FROM epg_guide_copy_state')).rows.map((r) => r.source_id)])) {
    const r = await copySource(db, id, guide.get(id));
    out.added += r.added; out.removed += r.removed;
    if (r.kept) out.kept.push(id);
  }
  // Rows of a source from before the copy kept a state, if the guide doesn't use it.
  out.removed += (await db.query('DELETE FROM epg_guide_programs WHERE NOT (source_id = ANY($1))', [[...guide.keys()]])).rowCount;
  const rows = (await db.query('SELECT count(*)::int AS n FROM epg_guide_programs')).rows[0].n;
  await db.query(`INSERT INTO epg_guide_programs_meta (id, refreshed_at, row_count) VALUES (1, NOW(), $1)
    ON CONFLICT (id) DO UPDATE SET refreshed_at = NOW(), row_count = $1`, [rows]);
  return { ...out, rows, sources: guide.size, channels: [...guide.values()].reduce((n, g) => n + g.ids.length, 0), ms: Date.now() - t };
}

module.exports = { refreshGuidePrograms, staleSources };
