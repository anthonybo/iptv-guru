/** Puts the listings of one guide file into epg_programs (workers/epgSync.js). */
const fs = require('fs');
const copyFrom = require('pg-copy-streams').from;
const xmltv = require('./xmltvStream');

const KEEP_FROM_MS = 6 * 3600e3;          // keep programmes that ended up to 6h ago
const KEEP_DAYS = 7;
// What can change about a listing; its id is made of the channel and the times.
const CONTENT = ['title', 'description', 'categories', 'sub_title', 'episode', 'icon', 'is_new', 'is_live', 'is_premiere'];

// COPY text format: backslash, tab and newlines escaped; \N is NULL.
const esc = (v) => (v === null || v === undefined ? '\\N'
  : String(v).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r'));
const pgArray = (list) => `{${list.map(c => `"${c.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;

const saveSource = (db, src) => db.query(
  `INSERT INTO epg_sources (id, name, url) VALUES ($1, $2, $3)
   ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, url = EXCLUDED.url`, [src.id, src.name, src.url]);

/**
 * Updated in place, and only vanished ones deleted (in load). Deleting all of
 * them fires the programmes FK cascade once per channel across every
 * epg_programs partition: 28k channels × 207 partitions ran 33+ minutes.
 */
const saveChannels = (db, src, channels) => db.query(
  `INSERT INTO epg_channels AS c (id, source_id, name, icon, last_updated)
   SELECT id, $2, name, icon, NOW() FROM unnest($1::text[], $3::text[], $4::text[]) AS t(id, name, icon)
   ON CONFLICT (id, source_id) DO UPDATE SET name = EXCLUDED.name, icon = EXCLUDED.icon, last_updated = NOW()
     WHERE (c.name, c.icon) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.icon)`,
  [channels.map(c => c.id), src.id, channels.map(c => c.name), channels.map(c => c.icon)]);

/** A guide just added: its channels alone, so the user's feeds can be linked to them before its listings are loaded. */
async function introduce(db, src, channels) {
  await saveSource(db, src);
  await saveChannels(db, src, channels);
}

/**
 * Stream the kept programmes into a temp table, then make the source's rows the
 * same in one short transaction.
 * @returns {Promise<{channels: number, programs: number, seen: number, added: number, removed: number}>} programs: how many it has now
 */
async function load(db, src, file, channels, want, onProgress, yieldToSaves = () => null) {
  await saveSource(db, src);
  await db.query(`CREATE TABLE IF NOT EXISTS "epg_programs_p_${src.id}" PARTITION OF epg_programs FOR VALUES IN ('${src.id}')`);

  await db.query('DROP TABLE IF EXISTS sync_programs');
  await db.query('CREATE TEMP TABLE sync_programs (LIKE epg_programs INCLUDING DEFAULTS)');
  const cols = 'id, channel_id, source_id, title, description, categories, start_time, stop_time, sub_title, episode, icon, is_new, is_live, is_premiere';
  const copy = db.query(copyFrom(`COPY sync_programs (${cols}) FROM STDIN`));
  const copyDone = new Promise((resolve, reject) => { copy.on('finish', resolve); copy.on('error', reject); });

  const known = new Set(channels.map(c => c.id));
  const keep = (id) => known.has(id) && (want === null || want.has(id));
  const size = fs.statSync(file).size;
  const now = Date.now();
  const result = await xmltv.readProgrammes(file, {
    keep, from: new Date(now - KEEP_FROM_MS), to: new Date(now + KEEP_DAYS * 86400e3),
    onBytes: (b) => onProgress(Math.min(1, b / size)),
    onBatch: (rows) => {
      let ok = true;
      for (const p of rows) {
        const line = [
          `${p.channel}_${p.start.getTime()}_${p.stop.getTime()}`, p.channel, src.id, p.title,
          p.desc ? p.desc.slice(0, 10000) : null, pgArray(p.categories.slice(0, 12)),
          p.start.toISOString(), p.stop.toISOString(), p.subTitle, p.episode, p.icon,
          p.isNew, p.isLive, p.isPremiere
        ].map(esc).join('\t');
        ok = copy.write(`${line}\n`);
      }
      // Pause the parse while an account is being saved (see saveYield).
      const paused = yieldToSaves();
      if (ok && !paused) return null;
      return Promise.all([ok ? null : new Promise(r => copy.once('drain', r)), paused]);
    }
  });
  copy.end();
  await copyDone;

  // Most listings are the ones already there, so only the difference is written. Replacing all of
  // them kept the disk busy for minutes: 760 s for US Locals on 2026-12-29, with nothing new in it.
  // Readers are never blocked; they keep seeing the old rows until COMMIT.
  await db.query('ANALYZE sync_programs');
  const total = (await db.query('SELECT count(DISTINCT id)::int AS n FROM sync_programs')).rows[0].n;
  const part = `"epg_programs_p_${src.id}"`;
  await db.query('BEGIN');
  try {
    await db.query('SET LOCAL synchronous_commit = off');
    // One that changed is deleted here and written again below.
    const removed = await db.query(`DELETE FROM ${part} p WHERE NOT EXISTS (SELECT 1 FROM sync_programs s
      WHERE s.id = p.id AND s.channel_id = p.channel_id AND (${CONTENT.map((c) => `s.${c}`).join(', ')}) IS NOT DISTINCT FROM (${CONTENT.map((c) => `p.${c}`).join(', ')}))`);
    await saveChannels(db, src, channels);
    await db.query('DELETE FROM epg_channels WHERE source_id = $1 AND NOT (id = ANY($2))', [src.id, channels.map(c => c.id)]);
    const ins = await db.query(
      `INSERT INTO epg_programs SELECT DISTINCT ON (s.id) s.* FROM sync_programs s
        WHERE NOT EXISTS (SELECT 1 FROM ${part} p WHERE p.id = s.id) ORDER BY s.id ON CONFLICT DO NOTHING`);
    await db.query(
      'UPDATE epg_sources SET channel_count = $2, program_count = $3, last_updated = NOW() WHERE id = $1',
      [src.id, channels.length, total]);
    await db.query('COMMIT');
    await db.query('DROP TABLE IF EXISTS sync_programs');
    // Until vacuumed, the partition's indexes still point at every deleted row:
    // after the first swap (3M rows out) a 13k-row guide read took 30s.
    if (removed.rowCount > 20000) {
      onProgress(1);
      await db.query(`VACUUM (ANALYZE) "epg_programs_p_${src.id}"`);
    }
    return { channels: channels.length, programs: total, seen: result.seen, added: ins.rowCount, removed: removed.rowCount };
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

module.exports = { load, introduce };
