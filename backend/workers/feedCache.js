/**
 * The feeds that could be guide channels, kept per account (epg_guide_feed_cache, migration 091).
 *
 * Linking the guide needs all of them at once (accounts are ranked against each other), and used to
 * read them from the 3.5 GB channel search every time: 12-29 min on 2026-12-29, nearly all of it
 * waiting for the disk, though only 7-10 of 454 accounts change in 6 hours. An account's own table
 * takes about a second to read, and is read again only when it has changed.
 */
const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const READ_AGAIN_MS = 7 * 864e5; // whatever the key says
const UNPACK = 50;               // accounts at a time

/**
 * What changes when an account's channels do. The table's file number and row counters catch every
 * writer; the account's own times miss edits and partial event refreshes. A crash resets the
 * counters: everything is read again once.
 */
async function keysOf(db, userId, rules) {
  const { rows } = await db.query(`
    SELECT s.id, concat_ws(':', c.oid, pg_relation_filenode(c.oid), pg_stat_get_tuples_inserted(c.oid), pg_stat_get_tuples_updated(c.oid),
                           pg_stat_get_tuples_deleted(c.oid), s.channel_count, s.last_successful_refresh, s.event_refresh_at) AS key
      FROM iptv_sources s LEFT JOIN pg_class c ON c.oid = COALESCE(to_regclass('iptv_channels_p_' || s.id), to_regclass('iptv_channels_default'))
     WHERE s.user_id = $1 ORDER BY s.id`, [userId]);
  const version = crypto.createHash('md5').update(rules).digest('hex').slice(0, 8);
  return rows.map((r) => ({ id: r.id, key: `${version}:${r.key}` }));
}

/**
 * Every feed that passes `filter` (SQL; `lineup` is its $2), in account order and then as stored.
 * Returns { feeds, readAt: account id → when its channels were read, reread: how many were }.
 * Saved account by account, so a run that is stopped carries on where it was.
 */
async function readFeeds(db, userId, { filter, lineup, pause = async () => {}, now = Date.now }) {
  const accounts = await keysOf(db, userId, filter + lineup);
  const ids = accounts.map((a) => a.id);
  await db.query('DELETE FROM epg_guide_feed_cache WHERE user_id = $1 AND NOT (iptv_source_id = ANY($2::int[]))', [userId, ids]);
  const cached = new Map((await db.query('SELECT iptv_source_id, key, read_at FROM epg_guide_feed_cache WHERE user_id = $1', [userId])).rows.map((r) => [r.iptv_source_id, r]));
  const readAt = new Map();
  let reread = 0;
  for (const { id, key } of accounts) {
    const have = cached.get(id);
    if (have && have.key === key && now() - new Date(have.read_at).getTime() < READ_AGAIN_MS) { readAt.set(id, new Date(have.read_at).getTime()); continue; }
    if (reread++) await pause();
    // The key is from before the read: a save in between is read again next time, never missed.
    const at = now();
    const { rows } = await db.query(
      `SELECT channel_id, name, tvg_id FROM iptv_channels WHERE source_id = ${parseInt(id, 10)} AND $1::int IS NOT NULL AND ${filter} ORDER BY ctid`, [userId, lineup]);
    const feeds = await gzip(JSON.stringify(rows.map((r) => [r.channel_id, r.name, r.tvg_id])));
    await db.query(`INSERT INTO epg_guide_feed_cache (user_id, iptv_source_id, key, read_at, feeds) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (user_id, iptv_source_id) DO UPDATE SET key = EXCLUDED.key, read_at = EXCLUDED.read_at, feeds = EXCLUDED.feeds`, [userId, id, key, new Date(at), feeds]);
    readAt.set(id, at);
  }
  const feeds = [];
  for (let i = 0; i < ids.length; i += UNPACK) {
    const { rows } = await db.query('SELECT iptv_source_id AS id, feeds FROM epg_guide_feed_cache WHERE user_id = $1 AND iptv_source_id = ANY($2::int[]) ORDER BY 1', [userId, ids.slice(i, i + UNPACK)]);
    for (const r of rows) {
      for (const [channel_id, name, tvg_id] of JSON.parse(await gunzip(r.feeds))) feeds.push({ source_id: r.id, channel_id, name, tvg_id });
    }
  }
  return { feeds, readAt, reread };
}

/**
 * What the player needs of some feeds: "account|channel" → { source_id, channel_id, name, stream_url, logo_url, type, source_name }.
 * Taken from the guide as it is for accounts not read since it was built; looked up for the others.
 */
async function details(db, userId, wanted, { readAt, pause = async () => {} }) {
  const sources = new Map((await db.query('SELECT id, type, name AS source_name FROM iptv_sources WHERE user_id = $1', [userId])).rows.map((s) => [s.id, s]));
  const built = (await db.query('SELECT built_at FROM epg_guide_link_state WHERE user_id = $1', [userId])).rows[0];
  const builtAt = built ? new Date(built.built_at).getTime() : 0;
  const known = new Map();
  for (const { feeds } of (await db.query('SELECT feeds FROM epg_guide_channels WHERE user_id = $1', [userId])).rows) {
    for (const f of feeds) if (readAt.get(f.sourceId) < builtAt) known.set(`${f.sourceId}|${f.id}`, { channel_id: f.id, name: f.name, stream_url: f.url, logo_url: f.logo });
  }
  const out = new Map();
  const missing = new Map(); // account -> channel ids
  const put = (id, row) => { const s = sources.get(id); if (s) out.set(`${id}|${row.channel_id}`, { ...row, source_id: id, type: s.type, source_name: s.source_name }); };
  for (const { source_id: id, channel_id: channel } of wanted) {
    const have = known.get(`${id}|${channel}`);
    if (have) put(id, have);
    else missing.set(id, (missing.get(id) || new Set()).add(channel));
  }
  let first = true;
  for (const [id, channels] of missing) {
    if (!first) await pause();
    first = false;
    const { rows } = await db.query(`SELECT channel_id, name, stream_url, logo_url FROM iptv_channels WHERE source_id = ${parseInt(id, 10)} AND channel_id = ANY($1::text[])`, [[...channels]]);
    for (const r of rows) put(id, r);
  }
  return out;
}

module.exports = { readFeeds, details };
