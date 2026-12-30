/** A list's listings, by channel id. Channels without any get a placeholder, so no row is blank. */
const pg = require('../postgresService');

const { placeholder, HOUR } = require('./placeholder');

async function rowsFrom(table, channels, from, to) {
  if (!channels.length) return [];
  // epg_programs keeps UTC in columns without a time zone; the Guide's copy has real times.
  const utc = table === 'epg_programs' ? " AT TIME ZONE 'UTC'" : '';
  const bound = (n) => `($${n}::timestamptz${utc})`;
  const { rows } = await pg.query(`
    SELECT source_id, channel_id, title, sub_title, description, categories, icon,
           start_time${utc} AS start, stop_time${utc} AS stop
      FROM ${table}
     WHERE source_id = ANY($1::text[]) AND channel_id = ANY($2::text[])
       AND stop_time > ${bound(3)} AND start_time < ${bound(4)}
     ORDER BY source_id, channel_id, ${table}.start_time`,
    [[...new Set(channels.map((c) => c.epg_source_id))], [...new Set(channels.map((c) => c.epg_channel_id))],
      new Date(from), new Date(to)]);
  return rows;
}

const byKey = (rows) => {
  const map = new Map();
  for (const r of rows) {
    const k = `${r.source_id}|${r.channel_id}`;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return map;
};

/** Map of channel id to its programs between two times (ms). */
async function programsFor(channels, from, to) {
  const key = (c) => `${c.epg_source_id}|${c.epg_channel_id}`;
  const real = channels.filter((c) => c.epg_source_id && c.epg_channel_id);
  // The Guide's copy is small and quick; only channels it doesn't have go to the full tables.
  const found = byKey(await rowsFrom('epg_guide_programs', real, from, to));
  for (const [k, v] of byKey(await rowsFrom('epg_programs', real.filter((c) => !found.has(key(c))), from, to))) found.set(k, v);
  return new Map(channels.map((c) => [c.id, found.get(key(c)) || placeholder(c, from, to)]));
}

/** The next hours from the last half hour on, for the page: the same listings a TV is sent (xmltv.php). */
async function guideFor(channels, now = Date.now()) {
  const from = Math.floor(now / (HOUR / 2)) * (HOUR / 2);
  const to = from + 8 * HOUR;
  const programs = {};
  for (const [id, list] of await programsFor(channels, from, to)) {
    programs[id] = list.map((p) => ({ title: p.title, sub_title: p.sub_title || undefined, start: p.start, stop: p.stop, placeholder: p.placeholder }));
  }
  return { from: new Date(from), to: new Date(to), programs };
}

module.exports = { guideFor, programsFor, HOUR };
