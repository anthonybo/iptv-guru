/**
 * Which guide sources there are and which are in use: config/epg_sources.json, as changed on the EPG
 * page (epg_source_choices), plus the sources users added themselves. The sync, the Guide's links and
 * the page all ask here, so they can't disagree. `db` is anything with query().
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CONFIG = path.join(__dirname, '../../config/epg_sources.json');
const CATALOG = path.join(__dirname, '../../config/guide_catalog.json');
const idOf = (url) => crypto.createHash('md5').update(url).digest('hex');

/** Guides that can be added from the page: [{ url, title, country, kind }]; no kind: a country's channels. */
const offered = () => JSON.parse(fs.readFileSync(CATALOG, 'utf8'));

/** Every source, also those off or removed. `userId` leaves out what other users added. */
async function all(db, userId = null) {
  const { sources } = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  const { rows: choices } = await db.query('SELECT url, enabled, removed, changed_at FROM epg_source_choices');
  const { rows: own } = await db.query('SELECT id, user_id, name, url, enabled, created_at FROM user_epg_sources WHERE $1::int IS NULL OR user_id = $1 ORDER BY id', [userId]);
  const chosen = new Map(choices.map((c) => [c.url, c]));
  const titled = new Map(offered().map((o) => [o.url, o]));
  const out = sources.map((s) => ({
    id: idOf(s.url), name: s.name, title: s.title || s.name, country: s.country || null, url: s.url, notes: s.notes || null, builtIn: true,
    enabled: Boolean(chosen.get(s.url)?.enabled ?? s.enabled) && !chosen.get(s.url)?.removed, removed: Boolean(chosen.get(s.url)?.removed),
    off: chosen.get(s.url)?.enabled === false && !chosen.get(s.url)?.removed, // by hand, so the page keeps showing it
    addedAt: chosen.get(s.url)?.enabled && !chosen.get(s.url)?.removed ? chosen.get(s.url).changed_at : null, // null: came with the app
    keep: s.keep || 'referenced', keepPattern: s.keepPattern || null
  }));
  for (const s of own) {
    const same = out.find((o) => o.url === s.url); // two users, or a built-in one added by hand
    if (same) same.enabled ||= s.enabled;
    else out.push({ id: idOf(s.url), rowId: s.id, name: s.name, title: s.name, country: titled.get(s.url)?.country || null, url: s.url, notes: null,
      builtIn: false, enabled: s.enabled, removed: false, off: !s.enabled, addedAt: s.created_at, keep: 'referenced', keepPattern: null });
  }
  return out;
}

/** The ones kept current. */
const enabled = async (db) => (await all(db)).filter((s) => s.enabled);

module.exports = { all, enabled, offered, idOf };
