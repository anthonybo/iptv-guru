/**
 * What each guide on offer (config/guide_catalog.json) would bring: how many channels it has, and how many
 * of the user's channels it covers that no guide in use does. Reads only the channel lists, so most of each
 * file is never downloaded. `lookup: false`: the website asks programs not to go through its files. Once a week, at the end of a sync; or by hand: node workers/guideCatalog.js
 */
const { Readable } = require('stream');
const xmltv = require('./xmltvStream');
const { enabled, offered } = require('../services/guideSources/catalog');

const AGAIN_AFTER = '7 days';
const AT_ONCE = 4;

async function channelIds(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 45e3);
  try {
    const res = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'IPTV-Guru-EPG/1.0' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const channels = await xmltv.readChannels(Readable.fromWeb(res.body));
    if (!channels.length) throw new Error('no channels in it');
    return { ids: channels.map((c) => c.id), bytes: Number(res.headers.get('content-length')) || null };
  } finally { clearTimeout(timer); ac.abort(); }
}

/** Looks up the ones not looked at for a week, or all of them. */
async function refresh(db, { every = false, onStep = () => {}, read = channelIds } = {}) {
  const using = await enabled(db);
  const { rows: recent } = await db.query(`SELECT url FROM guide_catalog_state WHERE checked_at > now() - interval '${AGAIN_AFTER}'`);
  const skip = new Set([...using.map((s) => s.url), ...(every ? [] : recent.map((r) => r.url))]);
  const due = offered().filter((o) => o.lookup !== false && !skip.has(o.url));
  let done = 0;
  const lane = async () => {
    for (let o = due.shift(); o; o = due.shift()) {
      const said = await read(o.url).catch((err) => ({ error: err.message }));
      let adds = null;
      if (said.ids) {
        const { rows } = await db.query(`
          SELECT count(*)::int AS n FROM (SELECT DISTINCT tvg_id FROM iptv_channels_search WHERE tvg_id = ANY($1)) t
           WHERE NOT EXISTS (SELECT 1 FROM epg_channels c WHERE c.id = t.tvg_id AND c.source_id = ANY($2))`, [said.ids, using.map((s) => s.id)]);
        adds = rows[0].n;
      }
      await db.query(`INSERT INTO guide_catalog_state (url, channels, adds, bytes, error) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (url) DO UPDATE SET channels = COALESCE($2, guide_catalog_state.channels), adds = COALESCE($3, guide_catalog_state.adds),
          bytes = COALESCE($4, guide_catalog_state.bytes), error = $5, checked_at = now()`, [o.url, said.ids?.length ?? null, adds, said.bytes ?? null, said.error ?? null]);
      done += 1;
      onStep(done, done + due.length);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, lane));
  return done;
}

module.exports = { refresh };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '../.env'), quiet: true });
  const pg = require('../services/postgresService');
  refresh(pg, { every: process.argv.includes('--every'), onStep: (n, of) => console.log(`${n}/${of}`) })
    .then(() => process.exit(0), (err) => { console.error(err.message); process.exit(1); });
}
