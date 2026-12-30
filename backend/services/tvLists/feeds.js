/**
 * What can play a channel right now, best first: the feeds chosen by hand, then the Guide's ranked
 * ones, one per account. A feed that just failed goes to the back for a while.
 */
const pg = require('../postgresService');
const { slotsFor } = require('../vodSlots');
const { ListError } = require('./lists');
const { getFeeds } = require('../guideService');
const { onAccounts } = require('./accountFeeds');
const { feedsOfAlwaysOn } = require('./alwaysOn');

const REST_MS = 2 * 60e3;      // gave no picture
const REST_ENDED_MS = 30e3;    // played, then stopped
const failed = new Map(); // "account|channel" -> when it may lead again

const keyOf = (f) => `${f.sourceId}|${f.id}`;
const rest = (feed, { played = false, now = Date.now() } = {}) => failed.set(keyOf(feed), now + (played ? REST_ENDED_MS : REST_MS));
const isResting = (feed, now = Date.now()) => {
  const until = failed.get(keyOf(feed));
  if (until && until <= now) failed.delete(keyOf(feed));
  return Boolean(until && until > now);
};

async function feedsFor(list, channelId) {
  const { rows: [channel] } = await pg.query(`
    SELECT c.id, c.name, c.feeds, c.only_chosen, c.epg_source_id || '|' || c.epg_channel_id AS key, g.feeds AS guide_feeds
      FROM tv_list_channels c
      LEFT JOIN epg_guide_channels g
        ON g.user_id = $3 AND g.epg_source_id = c.epg_source_id AND g.epg_channel_id = c.epg_channel_id
     WHERE c.list_id = $1 AND c.id = $2`, [list.id, Number(channelId) || 0, list.user_id]);
  if (!channel) return null;

  const allowed = list.source_ids && new Set(list.source_ids);
  const wanted = new Map();
  for (const f of channel.feeds) wanted.set(keyOf(f), f);              // chosen by hand: from any account
  if (!channel.only_chosen) {
    const own = allowed && channel.key && await onAccounts(list.user_id, list.source_ids, channel.key);
    for (const f of [...(own ? own.of(channel.key) : []), ...(channel.guide_feeds || [])]) {
      if ((!allowed || allowed.has(Number(f.sourceId))) && !wanted.has(keyOf(f))) wanted.set(keyOf(f), f);
    }
  }
  const order = [...wanted.values()].map((f) => ({ sourceId: Number(f.sourceId), id: f.id }));
  if (!order.length) return { channel, feeds: [] };

  // The address and login as they are now, from accounts that are still the user's.
  const { rows } = await pg.query(`
    SELECT c.source_id, c.channel_id, c.name, c.stream_url, c.source_type, c.source_username, c.source_mac
      FROM iptv_channels c JOIN iptv_sources s ON s.id = c.source_id
     WHERE c.source_id = ANY($1::int[]) AND c.channel_id = ANY($2::text[]) AND s.user_id = $3`,
    [[...new Set(order.map((f) => f.sourceId))], [...new Set(order.map((f) => f.id))], list.user_id]);
  const live = new Map(rows.filter((r) => r.stream_url).map((r) => [`${r.source_id}|${r.channel_id}`, r]));
  const feeds = order.filter((f) => live.has(keyOf(f))).map((f) => ({ ...f, ...live.get(keyOf(f)) }));
  const now = Date.now();
  return { channel, feeds: [...feeds.filter((f) => !isResting(f, now)), ...feeds.filter((f) => isResting(f, now)).sort((a, b) => failed.get(keyOf(a)) - failed.get(keyOf(b)))] };
}

/** The same feeds for the edit panel, in the order they are tried. No address: it holds the account's login. */
async function feedsOf(list, channelId) {
  const found = await feedsFor(list, channelId);
  if (!found) throw new ListError('Channel not found', 404);
  const chosen = new Set(found.channel.feeds.map(keyOf));
  const { rows } = await pg.query('SELECT id, name FROM iptv_sources WHERE user_id = $1 AND id = ANY($2::int[])',
    [list.user_id, [...new Set(found.feeds.map((f) => f.sourceId))]]);
  const account = new Map(rows.map((r) => [r.id, r.name]));
  return { feeds: found.feeds.map((f) => ({ sourceId: f.sourceId, id: f.id, name: f.name, account: account.get(f.sourceId) || '', chosen: chosen.has(keyOf(f)), resting: isResting(f) })) };
}

/** The feeds of a Guide channel, or a 24/7 one ("24/7|genre|title"), as this list would play them, before it is added: to test or preview. */
async function feedsOfGuide(list, key) {
  const cut = key.indexOf('|');
  const on = key.startsWith('24/7|');
  if (!on && !list.source_ids) return { feeds: await getFeeds(list.user_id, key.slice(0, cut), key.slice(cut + 1)) };
  const order = on ? await feedsOfAlwaysOn(list, key) : (await onAccounts(list.user_id, list.source_ids, key)).of(key);
  const { rows } = await pg.query(`
    SELECT c.source_id, c.channel_id, c.name, c.stream_url, c.logo_url, s.type, s.name AS account
      FROM iptv_channels c JOIN iptv_sources s ON s.id = c.source_id
     WHERE c.source_id = ANY($1::int[]) AND c.channel_id = ANY($2::text[]) AND s.user_id = $3`,
    [order.map((f) => f.sourceId), order.map((f) => f.id), list.user_id]);
  const live = new Map(rows.map((r) => [`${r.source_id}|${r.channel_id}`, r]));
  return { feeds: order.filter((f) => live.has(keyOf(f))).map((f) => {
    const r = live.get(keyOf(f));
    return { id: f.id, sourceId: f.sourceId, name: r.name, url: r.stream_url, logo: r.logo_url, sourceType: r.type, sourceName: r.account };
  }) };
}

/** Accounts whose connections are all in use go last: one more would cut off whoever is watching there. */
async function freeFirst(userId, feeds, { askMs = 1500 } = {}) {
  if (feeds.length < 2) return feeds;
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r({}), askMs); });
  const slots = await Promise.race([slotsFor(userId, feeds.slice(0, 6).map((f) => f.sourceId)).catch(() => ({})), late]);
  clearTimeout(timer);
  const taken = (f) => ['full', 'refused'].includes(slots[f.sourceId]?.state);
  return [...feeds.filter((f) => !taken(f)), ...feeds.filter(taken)];
}

module.exports = { freeFirst, feedsFor, feedsOf, feedsOfGuide, rest, isResting, REST_MS, forget: () => failed.clear() };
