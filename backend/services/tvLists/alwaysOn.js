/**
 * The "24/7" channels: one show or film round the clock. The Guide has none of them, the providers have
 * thousands, in groups of their own ("24/7 | COMEDY"), and the same one is on up to 190 accounts under
 * several spellings. Here each is one channel, by genre.
 *
 * Read from the (user, group, name) index alone: 80 groups in 0.2 s, a genre in 1-10 s when it isn't in
 * memory (2026-12-29), then kept for half an hour.
 */
const pg = require('../postgresService');
const { ListError } = require('./lists');

const FRESH_MS = 30 * 60e3;
const PER_CHANNEL = 12;
const GENRES = [ // the first that fits a group; groups in other languages fit none, a search still finds those
  ['Comedy', /\bcomedy\b/i], ['Classic', /\bclassic|\bretro\b/i], ['Crime', /\bcrime|\bmystery\b/i], ['Drama', /\bdrama\b/i],
  ['Action', /\baction\b/i], ['Sci-Fi', /\bsci.?fi\b/i], ['Reality', /\breality\b(?!-)/i], ['Kids', /\bkids\b|\bcartoons?\b|\bfamily\b|\banime\b/i],
  ['Movies', /\bmovies\b/i], ['Cooking', /\bcooking\b/i], ['Music', /\bmusic\b/i], ['Shows', /\bshows\b|\btv\b|\bchannels\b|\benglish\b/i]
];
const genreOf = (group) => GENRES.find(([, is]) => is.test(group))?.[0];
const SAME = 'user_id = $1 AND octet_length(name) <= 2000'; // as in the index

/** "US| 24/7: SEINFELD (1989) HD" -> "SEINFELD"; null for a divider or a name with nothing left. */
function titleOf(name) {
  const raw = String(name).normalize('NFKC');
  if (/^\W*[#=*~▬●•-]{2,}/.test(raw)) return null;
  const s = raw.replace(/\b24\s?[/x-]\s?7\b/gi, '|').replace(/\(\d{4}\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(uhd|fhd|hd|sd|hevc|4k|vip|raw|60fps)\b/gi, ' ')
    .replace(/^[\s|:\-–]*(?:us|usa|uk|en|eng|ca|am)\s*[|:\-–]/i, ' ')
    .replace(/\bgold tv\b/gi, ' ').replace(/[|\s]+/g, ' ').replace(/^[\s:\-–.]+|[\s:\-–]+$/g, '');
  return /[a-z0-9]{2}/i.test(s) ? s : null;
}
const keyOf = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '');
const shouting = (s) => s === s.toUpperCase();

const cache = new Map();
function kept(key, read) {
  const old = cache.get(key);
  if (old && Date.now() - old.at < FRESH_MS) return old.ready;
  const entry = { at: Date.now(), ready: read() };
  cache.set(key, entry);
  entry.ready.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
  return entry.ready;
}

/** Genre -> its groups. Steps from one group to the next, so it reads one row of each. */
const groupsOf = (userId) => kept(`${userId}`, async () => {
  const next = (after) => `SELECT group_title FROM iptv_channels_search WHERE ${SAME} AND group_title ${after} AND group_title < '24/8' ORDER BY group_title LIMIT 1`;
  const { rows } = await pg.query(`
    WITH RECURSIVE g AS ((${next(">= '24/7'").replace('SELECT group_title', 'SELECT group_title AS t')})
      UNION ALL SELECT (${next('> g.t')}) FROM g WHERE g.t IS NOT NULL)
    SELECT t FROM g WHERE t IS NOT NULL`, [userId]);
  const by = new Map();
  for (const { t } of rows) { const genre = genreOf(t); if (genre) by.set(genre, [...(by.get(genre) || []), t]); }
  return by;
});

const genres = async (userId) => { const by = await groupsOf(userId); return GENRES.map(([name]) => name).filter((name) => by.has(name)); };

const readGenre = (userId, genre) => kept(`${userId}|${genre}`, async () => {
  const groups = (await groupsOf(userId)).get(genre);
  if (!groups) throw new ListError('No such kind of 24/7 channel', 404);
  const { rows } = await pg.query(`SELECT name, count(*)::int AS n FROM iptv_channels_search WHERE ${SAME} AND group_title = ANY($2::text[]) GROUP BY 1`, [userId, groups]);
  const by = new Map();
  for (const { name, n } of rows) {
    const title = titleOf(name);
    const key = title && keyOf(title);
    if (!key) continue;
    const c = by.get(key) || { key, name: title, n: 0, names: [] };
    if (shouting(c.name) && !shouting(title)) c.name = title;
    c.n += n;
    c.names.push(name);
    by.set(key, c);
  }
  return { groups, by };
});

/** Every 24/7 channel of a genre: [{ key, name, feed_count }]. With only some accounts in the list the count isn't known. */
async function channels(list, genre) {
  const { by } = await readGenre(list.user_id, genre);
  return [...by.values()].map((c) => ({ key: `24/7|${genre}|${c.key}`, name: c.name, category: '24/7', logo: null, feed_count: list.source_ids ? null : c.n }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }));
}

/** One channel's feeds on the list's accounts, [{ sourceId, id }]: one an account, another provider before a second account on one. */
async function feedsOfAlwaysOn(list, key) {
  const [, genre, id] = String(key).split('|');
  const { groups, by } = await readGenre(list.user_id, genre);
  const channel = by.get(id);
  if (!channel) return [];
  const { rows } = await pg.query(`
    SELECT c.source_id, min(c.channel_id) AS id, s.url FROM iptv_channels_search c JOIN iptv_sources s ON s.id = c.source_id AND s.user_id = $1
     WHERE c.user_id = $1 AND octet_length(c.name) <= 2000 AND c.group_title = ANY($2::text[]) AND c.name = ANY($3::text[]) AND ($4::int[] IS NULL OR c.source_id = ANY($4::int[]))
     GROUP BY c.source_id, s.url, s.last_refresh_status, s.failure_count
     ORDER BY s.last_refresh_status IS DISTINCT FROM 'success', COALESCE(s.failure_count, 0), c.source_id`, [list.user_id, groups, channel.names, list.source_ids]);
  const turns = new Map(); // how many of a provider's accounts came before
  const host = (url) => { try { return new URL(url).hostname; } catch { return url; } };
  return rows.map((r) => { const h = host(r.url); const turn = turns.get(h) || 0; turns.set(h, turn + 1); return { sourceId: r.source_id, id: r.id, turn }; })
    .sort((a, b) => a.turn - b.turn).slice(0, PER_CHANNEL).map(({ sourceId, id: feed }) => ({ sourceId, id: feed }));
}

module.exports = { genres, channels, feedsOfAlwaysOn, titleOf, genreOf, forgetAlwaysOn: () => cache.clear() };
