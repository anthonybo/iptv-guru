/**
 * Turns the old published login into a list with the same username and password, so TVs keep
 * working. A match becomes the Guide's channel when the names agree (which brings listings and
 * backups), else its own feed if that still exists. The rest is reported, not guessed.
 */
const fs = require('fs');
const pg = require('../postgresService');
const { ListError } = require('./lists');

/** "SLING| AMC + ᴿᴬᵂ" and "US: AMC+ HD (East)" are the same channel; "AMC" and "AMC+ (West)" are others. */
const plain = (name) => String(name || '').toLowerCase()
  .replace(/^\s*[a-z]{2,6}\s*(?:[|:]|-\s)\s*/, '').replace(/&/g, ' and ').replace(/\+/g, ' plus ')
  .replace(/\bnational geographic\b/g, 'nat geo').replace(/\bpacific\b/g, 'west')
  .replace(/\b(?:hd|fhd|uhd|sd|4k|hevc|raw|east|us|usa|pc|channel|network|tv)\b/g, ' ').replace(/reelzchannel/g, 'reelz')
  .replace(/[^a-z0-9]+/g, '');
const cleanedName = (name) => name.replace(/^\s*[a-z]{2,6}\s*(?:[|:]|-\s)\s*/i, '').replace(/[^\x20-\x7e]+|\bHD\b/g, '').trim();
const guideIdName = (id) => String(id).replace(/\.us(?:2|_locals\d*)?$/, '').replace(/\./g, ' ');

/** The names in the old playlist file, by channel id. */
function namesInPlaylist(file) {
  const names = new Map();
  let lines = [];
  try { lines = fs.readFileSync(file, 'utf8').split('\n'); } catch { /* no file: the guide's names do */ }
  lines.forEach((line, i) => {
    const name = /^#EXTINF.*?,(.*)$/.exec(line)?.[1];
    const id = name && /\/stream\/([^?]+)/.exec(lines[i + 1] || '')?.[1];
    if (id) names.set(decodeURIComponent(id), name.trim());
  });
  return names;
}

/** The user's feeds with this very name, one per account: for channels the Guide does not have. */
async function feedsNamed(userId, name) {
  if (/\d{1,2}:\d\d|\bvs\b/i.test(name)) return []; // one night's game
  // octet_length: the index by name leaves out absurdly long ones, and is only used when we do too.
  const { rows } = await pg.query(`
    SELECT DISTINCT ON (source_id) source_id, channel_id FROM iptv_channels_search
     WHERE user_id = $1 AND name = $2 AND octet_length(name) <= 2000 ORDER BY source_id LIMIT 12`, [userId, name]);
  return rows.map((r) => ({ sourceId: r.source_id, id: r.channel_id }));
}

/** Whether there is a login from the old Credentials page that is not a list yet. */
async function hasOldLogin(userId) {
  const { rows } = await pg.query(`
    SELECT EXISTS (SELECT 1 FROM tv_list_logins l WHERE l.username = c.username) AS done
      FROM credentials c WHERE user_id = $1 ORDER BY last_used DESC NULLS LAST, id DESC LIMIT 1`, [userId]);
  return Boolean(rows[0] && !rows[0].done);
}

async function bringOver(userId) {
  const { rows: [login] } = await pg.query(
    'SELECT username, password, m3u_file FROM credentials WHERE user_id = $1 ORDER BY last_used DESC NULLS LAST, id DESC LIMIT 1', [userId]);
  if (!login) throw new ListError('There is no old TV login to bring over', 404);
  if ((await pg.query('SELECT 1 FROM tv_list_logins WHERE username = $1', [login.username])).rowCount) {
    throw new ListError('The old TV login was already brought over', 409);
  }
  const { rows: matches } = await pg.query(`
    SELECT DISTINCT ON (m.iptv_channel_id) m.iptv_channel_id, m.epg_channel_id, m.iptv_source_id, m.use_dummy_epg,
           c.name, c.group_title, c.source_id
      FROM epg_matches m
      LEFT JOIN LATERAL (
        SELECT s.source_id, s.name, s.group_title FROM iptv_channels_search s
         WHERE s.user_id = $1 AND s.channel_id = m.iptv_channel_id AND s.source_id = m.iptv_source_id LIMIT 1) c ON true
     WHERE m.user_id = $1 ORDER BY m.iptv_channel_id, m.updated_at DESC`, [userId]);
  const playlist = namesInPlaylist(login.m3u_file);
  const { rows: named } = await pg.query('SELECT id, min(name) AS name FROM epg_channels WHERE id = ANY($1::text[]) GROUP BY id',
    [matches.filter((m) => !m.use_dummy_epg).map((m) => m.epg_channel_id)]);
  const guideNames = new Map(named.map((n) => [n.id, n.name]));
  const { rows: guide } = await pg.query('SELECT epg_source_id, epg_channel_id, name, category FROM epg_guide_channels WHERE user_id = $1', [userId]);
  const byName = new Map();
  // A station's name ("FOX 10") is not unique in the country; its call sign is.
  for (const g of guide) for (const n of g.category === 'Locals' ? [guideIdName(g.epg_channel_id)] : [g.name, guideIdName(g.epg_channel_id)]) {
    if (!byName.has(plain(n))) byName.set(plain(n), g);
  }

  const channels = [];
  const missing = [];
  const used = new Set();
  for (const m of matches) {
    // Most trusted first: the name it had on the TV. Without an account saved, the channel id alone
    // may belong to another provider's channel, so it is not used to find a name.
    const names = [playlist.get(m.iptv_channel_id), m.name, ...(m.use_dummy_epg ? [] : [guideNames.get(m.epg_channel_id), guideIdName(m.epg_channel_id)])].filter(Boolean);
    const g = names.map((n) => byName.get(plain(n))).find(Boolean)
      || names.map((n) => byName.get(plain(n).replace(/west$/, ''))).find(Boolean); // no West feed: the East one
    const key = g && `${g.epg_source_id}|${g.epg_channel_id}`;
    if (g && !used.has(key)) {
      used.add(key);
      channels.push({ name: g.name, category: g.category, epg_source_id: g.epg_source_id, epg_channel_id: g.epg_channel_id, feeds: [] });
    } else if (!g) {
      const feeds = m.source_id ? [{ sourceId: m.source_id, id: m.iptv_channel_id }] : names[0] ? await feedsNamed(userId, playlist.get(m.iptv_channel_id) || names[0]) : [];
      if (feeds.length) {
        channels.push({ name: m.name || cleanedName(names[0]), category: m.group_title || 'Other', epg_source_id: null, epg_channel_id: null, feeds });
      } else missing.push(names[0] || m.epg_channel_id);
    }
  }
  channels.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const list = await pg.transaction(async (client) => {
    const { rows: [row] } = await client.query(
      "INSERT INTO tv_lists (user_id, name) VALUES ($1, 'My channels') RETURNING id", [userId]);
    await client.query('INSERT INTO tv_list_logins (list_id, username, password) VALUES ($1, $2, $3)', [row.id, login.username, login.password]);
    await client.query(`
      INSERT INTO tv_list_channels (list_id, number, name, category, epg_source_id, epg_channel_id, feeds)
      SELECT $1, x.n, x.name, x.category, x.epg_source_id, x.epg_channel_id, x.feeds
        FROM jsonb_to_recordset($2::jsonb) AS x(n int, name text, category text, epg_source_id text, epg_channel_id text, feeds jsonb) ORDER BY x.n`,
      [row.id, JSON.stringify(channels.map((c, i) => ({ ...c, n: i + 1 })))]);
    return row;
  });
  return { listId: list.id, added: channels.length, missing };
}

module.exports = { bringOver, hasOldLogin, plain };
