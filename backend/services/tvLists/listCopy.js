/**
 * Everything the list server (listServer/) needs to work without this computer: the lists, each channel's
 * feeds on every account that carries it, those accounts' logins, and where the listings come from.
 */
const pg = require('../postgresService');
const { ofList } = require('./channels');
const { all } = require('./lists');

const PER_CHANNEL = 60;

async function feedsOfList(list) {
  // Read cold, a long list takes longer than a page may: 28 s for two channels once (2026-12-29).
  const { rows } = await pg.transaction(async (client) => {
    await client.query("SET LOCAL statement_timeout = '10min'");
    return client.query(`
    WITH mine AS (
      SELECT c.id AS channel, 0 AS tier, f.n::float AS place, (f.v->>'sourceId')::int AS source_id, f.v->>'id' AS feed
        FROM tv_list_channels c, jsonb_array_elements(c.feeds) WITH ORDINALITY f(v, n) WHERE c.list_id = $1
      UNION ALL
      SELECT c.id, 1, f.n, (f.v->>'sourceId')::int, f.v->>'id'
        FROM tv_list_channels c JOIN epg_guide_channels g ON g.user_id = $2 AND g.epg_source_id = c.epg_source_id AND g.epg_channel_id = c.epg_channel_id,
             jsonb_array_elements(g.feeds) WITH ORDINALITY f(v, n)
       WHERE c.list_id = $1 AND NOT c.only_chosen AND ($3::int[] IS NULL OR (f.v->>'sourceId')::int = ANY($3::int[]))
      UNION ALL
      SELECT c.id, 2, -l.score, l.iptv_source_id, l.iptv_channel_id
        FROM tv_list_channels c JOIN epg_guide_links l ON l.user_id = $2 AND l.epg_source_id = c.epg_source_id AND l.epg_channel_id = c.epg_channel_id
       WHERE c.list_id = $1 AND NOT c.only_chosen AND ($3::int[] IS NULL OR l.iptv_source_id = ANY($3::int[]))
    ), best AS (SELECT DISTINCT ON (channel, source_id, feed) * FROM mine ORDER BY channel, source_id, feed, tier, place),
    -- an account's second feed of a channel goes after every account's first
    turns AS (SELECT *, row_number() OVER (PARTITION BY channel, source_id ORDER BY tier, place, feed) AS turn FROM best)
    SELECT t.channel, t.source_id, t.feed, x.stream_url
      FROM turns t JOIN iptv_channels_search x ON x.source_id = t.source_id AND x.channel_id = t.feed AND x.user_id = $2
     WHERE COALESCE(x.stream_url, '') <> '' ORDER BY t.channel, t.tier = 0 DESC, t.turn, t.tier, t.place, t.source_id, t.feed`,
  [list.id, list.user_id, list.source_ids]);
  });
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.channel)) by.set(r.channel, []);
    const feeds = by.get(r.channel);
    if (feeds.length < PER_CHANNEL) feeds.push({ sourceId: r.source_id, id: r.feed, url: r.stream_url });
  }
  return by;
}

/** The user's lists as the list server reads them (lists.json). It holds logins: never log or serve it. */
async function copyFor(userId) {
  const lists = await all(userId);
  const out = [];
  for (const list of lists) {
    const feeds = await feedsOfList(list);
    const channels = (await ofList(list)).map((c) => ({
      id: c.id, number: c.number, name: c.name, logo: c.logo, category: c.category,
      epg_source_id: c.epg_source_id, epg_channel_id: c.epg_channel_id, feeds: feeds.get(c.id) || []
    }));
    out.push({ id: list.id, name: list.name, logins: list.logins.map(({ username, password }) => ({ username, password })), created_at: list.created_at, channels });
  }
  const every = out.flatMap((l) => l.channels);
  const { rows: accounts } = await pg.query('SELECT id, type, url, username, password, COALESCE(mac, mac_address) AS mac FROM iptv_sources WHERE user_id = $1 AND id = ANY($2::int[])',
    [userId, [...new Set(every.flatMap((c) => c.feeds.map((f) => f.sourceId)))]]);
  const { rows: guides } = await pg.query('SELECT id, name, url FROM epg_sources WHERE id = ANY($1::text[]) ORDER BY id',
    [[...new Set(every.map((c) => c.epg_source_id).filter(Boolean))]]);
  return { lists: out, accounts: Object.fromEntries(accounts.map(({ id, ...a }) => [id, a])), guides };
}

module.exports = { copyFor };
