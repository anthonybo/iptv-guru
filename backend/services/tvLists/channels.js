/**
 * The channels of one list. Most come from the TV guide, which brings their listings and a ranked
 * set of feeds; others are any feed of the user's accounts, with or without a guide.
 *
 * `number` is both the order and what the TV shows. `id` is what TV apps remember, so nothing here
 * changes it.
 */
const pg = require('../postgresService');
const { ListError, get } = require('./lists');
const { onAccounts } = require('./accountFeeds');

const MAX_CHANNELS = 5000;
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const keyOf = (c) => `${c.epgSourceId}|${c.epgChannelId}`;

/** Feeds chosen by hand, kept as account + channel only: never a URL, which holds the login. */
function cleanFeeds(feeds) {
  if (feeds == null) return [];
  if (!Array.isArray(feeds)) throw new ListError('feeds must be a list');
  return feeds.slice(0, 30).map((f) => ({ sourceId: Number(f?.sourceId), id: text(f?.id, 255) }))
    .filter((f) => Number.isInteger(f.sourceId) && f.id);
}

const withList = (userId, listId, work) => get(userId, listId).then((list) => pg.transaction(async (client) => {
  await client.query('SELECT id FROM tv_lists WHERE id = $1 FOR UPDATE', [list.id]); // one change at a time
  const out = await work(client, list);
  await client.query('UPDATE tv_lists SET updated_at = now() WHERE id = $1', [list.id]);
  return out;
}));

/** Numbers the channels from 1, each category kept together: that is how TV apps show them. */
const renumber = (client, listId) => client.query(`
  UPDATE tv_list_channels c SET number = o.n
    FROM (SELECT id, row_number() OVER (ORDER BY first, category, number) AS n
            FROM (SELECT id, number, category, min(number) OVER (PARTITION BY category) AS first
                    FROM tv_list_channels WHERE list_id = $1) g) o
   WHERE c.id = o.id AND c.number <> o.n`, [listId]);
// Moved to another category, a channel goes last there; its old number could pull that category forward.
const TO_END = 'number + 1000000';

/** The list's channels in order, each with how many feeds can play it. */
async function ofList(list) {
  const own = list.source_ids && await onAccounts(list.user_id, list.source_ids);
  const { rows } = await pg.query(`
    SELECT c.id, c.number, c.name, COALESCE(c.logo, g.logo) AS logo, c.logo AS own_logo, c.category,
           c.epg_source_id, c.epg_channel_id, c.feeds, c.only_chosen, g.name AS guide_name,
           COALESCE(jsonb_array_length(g.feeds), 0) AS guide_feeds,
           (SELECT count(*) FROM jsonb_array_elements(c.feeds) f
             JOIN iptv_channels_search s ON s.source_id = (f->>'sourceId')::int AND s.channel_id = f->>'id' AND s.user_id = $2)::int AS chosen_feeds
      FROM tv_list_channels c
      LEFT JOIN epg_guide_channels g
        ON g.user_id = $2 AND g.epg_source_id = c.epg_source_id AND g.epg_channel_id = c.epg_channel_id
     WHERE c.list_id = $1 ORDER BY c.number`, [list.id, list.user_id]);
  return rows.map(({ guide_feeds: any, chosen_feeds: chosen, ...c }) => {
    const guide = own ? own.of(`${c.epg_source_id}|${c.epg_channel_id}`).length : any;
    return { ...c, feed_count: c.only_chosen ? chosen : Math.max(guide, chosen) };
  });
}

/**
 * Adds channels, each at the end of its category. `items`: { key: 'source|channel' } for one of the Guide's, or
 * { name, feeds, epgSourceId?, epgChannelId? }. A Guide channel already in the list is skipped.
 */
async function add(userId, listId, items) {
  if (!Array.isArray(items) || !items.length) throw new ListError('No channels to add');
  if (items.length > MAX_CHANNELS) throw new ListError(`At most ${MAX_CHANNELS} channels at once`);
  return withList(userId, listId, async (client, list) => {
    const keys = items.map((i) => i.key).filter(Boolean);
    const { rows: guide } = keys.length ? await client.query(`
      SELECT epg_source_id, epg_channel_id, name, category FROM epg_guide_channels
       WHERE user_id = $1 AND epg_source_id || '|' || epg_channel_id = ANY($2::text[])`, [userId, keys]) : { rows: [] };
    const known = new Map(guide.map((g) => [`${g.epg_source_id}|${g.epg_channel_id}`, g]));
    const { rows: mine } = await client.query(
      'SELECT number, epg_source_id, epg_channel_id FROM tv_list_channels WHERE list_id = $1', [list.id]);
    const have = new Set(mine.map((c) => `${c.epg_source_id}|${c.epg_channel_id}`));
    let number = Math.max(0, ...mine.map((c) => c.number));

    const fresh = [];
    let skipped = 0;
    for (const item of items) {
      const g = item.key && known.get(item.key);
      const feeds = cleanFeeds(item.feeds);
      if (item.key ? !g || have.has(item.key) : !feeds.length) { skipped += 1; continue; }
      if (item.key) have.add(item.key);
      number += 1;
      fresh.push({
        number,
        name: text(item.name, 120) || g?.name || 'Channel',
        category: text(item.category, 60) || g?.category || 'Other',
        logo: text(item.logo, 1000) || null,
        epg_source_id: g ? g.epg_source_id : text(item.epgSourceId, 255) || null,
        epg_channel_id: g ? g.epg_channel_id : text(item.epgChannelId, 255) || null,
        feeds
      });
    }
    if (mine.length + fresh.length > MAX_CHANNELS) throw new ListError(`A list holds at most ${MAX_CHANNELS} channels`);
    const { rows } = await client.query(`
      INSERT INTO tv_list_channels (list_id, number, name, category, logo, epg_source_id, epg_channel_id, feeds)
      SELECT $1, x.number, x.name, x.category, x.logo, x.epg_source_id, x.epg_channel_id, x.feeds
        FROM jsonb_to_recordset($2::jsonb) AS x(number int, name text, category text, logo text,
             epg_source_id text, epg_channel_id text, feeds jsonb)
       ORDER BY x.number RETURNING id`, [list.id, JSON.stringify(fresh)]);
    await renumber(client, list.id);
    return { added: rows.length, skipped, ids: rows.map((r) => r.id) };
  });
}

/** Changes one channel's name, logo, category, guide or feeds. */
async function update(userId, listId, channelId, changes = {}) {
  return withList(userId, listId, async (client, list) => {
    const set = {};
    if ('name' in changes) {
      set.name = text(changes.name, 120);
      if (!set.name) throw new ListError('A channel needs a name');
    }
    if ('category' in changes) set.category = text(changes.category, 60) || 'Other';
    if ('logo' in changes) set.logo = text(changes.logo, 1000) || null;
    if ('epgChannelId' in changes) {
      set.epg_channel_id = text(changes.epgChannelId, 255) || null;
      set.epg_source_id = set.epg_channel_id ? text(changes.epgSourceId, 255) || null : null;
      if (set.epg_channel_id && !set.epg_source_id) throw new ListError('A guide channel needs its guide source');
    }
    if ('feeds' in changes) set.feeds = JSON.stringify(cleanFeeds(changes.feeds));
    if ('onlyChosen' in changes) set.only_chosen = Boolean(changes.onlyChosen);
    const columns = Object.keys(set);
    if (!columns.length) throw new ListError('Nothing to change');
    const { rowCount } = await client.query(`
      UPDATE tv_list_channels SET ${columns.map((c, i) => `${c} = $${i + 3}`).join(', ')}
             ${set.category ? `, number = CASE WHEN category = $${columns.indexOf('category') + 3} THEN number ELSE ${TO_END} END` : ''}
       WHERE list_id = $1 AND id = $2`, [list.id, Number(channelId) || 0, ...Object.values(set)]);
    if (!rowCount) throw new ListError('Channel not found', 404);
    if (set.category) await renumber(client, list.id);
  });
}

/**
 * Puts these channels first, in this order, the rest after them. `move` ({ id, category }) is a
 * channel dropped into another category.
 */
async function reorder(userId, listId, ids, move) {
  if (!Array.isArray(ids)) throw new ListError('ids must be a list');
  return withList(userId, listId, async (client, list) => {
    if (move) {
      await client.query('UPDATE tv_list_channels SET category = $3 WHERE list_id = $1 AND id = $2',
        [list.id, Number(move.id) || 0, text(move.category, 60) || 'Other']);
    }
    await client.query(`
    UPDATE tv_list_channels c SET number = o.n
      FROM (SELECT id, row_number() OVER (ORDER BY array_position($2::int[], id) NULLS LAST, number) AS n
              FROM tv_list_channels WHERE list_id = $1) o
     WHERE c.id = o.id AND c.number <> o.n`, [list.id, ids.map(Number).filter(Number.isInteger)]);
    await renumber(client, list.id);
  });
}

async function removeMany(userId, listId, ids) {
  return withList(userId, listId, async (client, list) => {
    const { rowCount } = await client.query('DELETE FROM tv_list_channels WHERE list_id = $1 AND id = ANY($2::int[])',
      [list.id, (ids || []).map(Number).filter(Number.isInteger)]);
    await renumber(client, list.id);
    return rowCount;
  });
}

/** Moves channels to a category; `from` renames a whole one. In this list only. */
async function setCategory(userId, listId, { ids, from, to }) {
  const name = text(to, 60);
  if (!name) throw new ListError('Give the category a name');
  return withList(userId, listId, async (client, list) => {
    const { rowCount } = await client.query(`
      UPDATE tv_list_channels SET category = $2 ${ids ? `, number = ${TO_END}` : ''}
       WHERE list_id = $1 AND category <> $2 AND ${ids ? 'id = ANY($3::int[])' : 'category = $3'}`,
    [list.id, name, ids ? ids.map(Number).filter(Number.isInteger) : text(from, 60)]);
    await renumber(client, list.id);
    return rowCount;
  });
}

module.exports = { ofList, add, update, reorder, removeMany, setCategory, keyOf };
