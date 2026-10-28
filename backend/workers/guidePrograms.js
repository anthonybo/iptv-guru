/**
 * epg_guide_programs (migration 065): listings for guide channels only, from
 * 3 hours ago to 48 hours ahead, copied out of epg_programs so the guide reads a
 * small table that stays in memory (16.5s cold → milliseconds).
 *
 * Rebuilt by the sync worker after guide links or listings change, and when
 * the copy is older than STALE_MS (the 48h window slides).
 */
const STALE_MS = 3 * 3600e3;

/** Replace the copy in one transaction; readers see the old rows until COMMIT. */
async function refreshGuidePrograms(db) {
  const t = Date.now();
  const { rows: chans } = await db.query(
    'SELECT DISTINCT epg_source_id, epg_channel_id FROM epg_guide_channels');
  const sources = [...new Set(chans.map(c => c.epg_source_id))];
  const ids = [...new Set(chans.map(c => c.epg_channel_id))];
  await db.query('BEGIN');
  try {
    await db.query('DELETE FROM epg_guide_programs');
    // epg_programs holds UTC in timestamp-without-time-zone columns.
    const ins = await db.query(`
      INSERT INTO epg_guide_programs
        (source_id, channel_id, start_time, stop_time, title, sub_title, episode, description,
         categories, icon, is_new, is_live, is_premiere)
      SELECT DISTINCT ON (source_id, channel_id, start_time)
             source_id, channel_id, start_time AT TIME ZONE 'UTC', stop_time AT TIME ZONE 'UTC',
             title, sub_title, episode, description, categories, icon, is_new, is_live, is_premiere
        FROM epg_programs
       WHERE source_id = ANY($1) AND channel_id = ANY($2)
         AND stop_time > (NOW() AT TIME ZONE 'UTC') - interval '3 hours'
         AND start_time < (NOW() AT TIME ZONE 'UTC') + interval '48 hours'
       ORDER BY source_id, channel_id, start_time`, [sources, ids]);
    await db.query(`INSERT INTO epg_guide_programs_meta (id, refreshed_at, row_count) VALUES (1, NOW(), $1)
      ON CONFLICT (id) DO UPDATE SET refreshed_at = NOW(), row_count = $1`, [ins.rowCount]);
    await db.query('COMMIT');
    return { rows: ins.rowCount, channels: ids.length, ms: Date.now() - t };
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

/** True when the copy is missing or older than STALE_MS. */
async function guideProgramsStale(db) {
  const { rows } = await db.query('SELECT refreshed_at FROM epg_guide_programs_meta WHERE id = 1');
  return !rows[0] || Date.now() - new Date(rows[0].refreshed_at).getTime() > STALE_MS;
}

module.exports = { refreshGuidePrograms, guideProgramsStale };
