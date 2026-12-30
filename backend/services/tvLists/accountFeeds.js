/**
 * The Guide's channels on the accounts a list is limited to.
 *
 * The Guide shows 12 feeds a channel, picked from all of the user's accounts. Measured 2026-12-29 with
 * 489 accounts: half of them were among the 12 for no channel at all. So a limited list reads what each
 * of its own accounts carries, which the guide rebuild writes (epg_guide_account_feeds). Before the first
 * rebuild that writes it, epg_guide_links (at most 60 a channel over all accounts) and the Guide's own 12 serve.
 */
const pg = require('../postgresService');

const PER_CHANNEL = 12;

/** [{ iptv_source_id, feeds: { channel key: [ids, best first] } }], for one channel when `key` is given. */
async function carried(userId, ids, key) {
  const one = key ?? null;
  try {
    const { rows } = await pg.query(`
      SELECT iptv_source_id, CASE WHEN $3::text IS NULL THEN feeds ELSE jsonb_build_object($3::text, COALESCE(feeds->$3::text, '[]')) END AS feeds
        FROM epg_guide_account_feeds WHERE user_id = $1 AND iptv_source_id = ANY($2::int[])`, [userId, ids, one]);
    if (rows.length || (await pg.query('SELECT 1 FROM epg_guide_account_feeds WHERE user_id = $1 LIMIT 1', [userId])).rows.length) return rows;
  } catch (e) {
    if (e.code !== '42P01') throw e; // no such table yet: migration 087
  }
  const cut = one === null ? 0 : one.indexOf('|');
  const only = one === null ? '' : ' AND epg_source_id = $3 AND epg_channel_id = $4';
  return (await pg.query(`
    SELECT iptv_source_id, jsonb_object_agg(key, ids) AS feeds FROM (
      SELECT iptv_source_id, key, jsonb_agg(id ORDER BY score DESC, id) AS ids FROM (
        SELECT iptv_source_id, key, id, max(score) AS score FROM (
          SELECT iptv_source_id, epg_source_id || '|' || epg_channel_id AS key, iptv_channel_id AS id, score
            FROM epg_guide_links WHERE user_id = $1 AND iptv_source_id = ANY($2::int[])${only}
          UNION ALL
          SELECT (f->>'sourceId')::int, epg_source_id || '|' || epg_channel_id, f->>'id', 0
            FROM epg_guide_channels, jsonb_array_elements(feeds) f
           WHERE user_id = $1 AND (f->>'sourceId')::int = ANY($2::int[])${only}) every
         GROUP BY 1, 2, 3) one
       GROUP BY 1, 2) l
     GROUP BY 1`, one === null ? [userId, ids] : [userId, ids, one.slice(0, cut), one.slice(cut + 1)])).rows;
}

/**
 * `{ of(key), count(key) }`: a channel's feeds on these accounts, best first, and how many there are.
 * The accounts take turns, those that refresh without trouble first, so a second feed of one account
 * comes after the first of every other.
 */
async function onAccounts(userId, sourceIds, key) {
  const { rows: accounts } = await pg.query(`
    SELECT id FROM iptv_sources WHERE user_id = $1 AND id = ANY($2::int[])
     ORDER BY last_refresh_status IS DISTINCT FROM 'success', COALESCE(failure_count, 0), id`, [userId, sourceIds]);
  const by = new Map((await carried(userId, accounts.map((a) => a.id), key)).map((r) => [r.iptv_source_id, r.feeds]));
  const each = (k) => accounts.map(({ id }) => ({ sourceId: id, ids: by.get(id)?.[k] || [] }));
  return {
    count: (k) => each(k).reduce((n, a) => n + a.ids.length, 0),
    of(k) {
      const mine = each(k);
      const out = [];
      for (let turn = 0; out.length < PER_CHANNEL && mine.some((a) => a.ids[turn]); turn++) {
        for (const a of mine) if (a.ids[turn] && out.length < PER_CHANNEL) out.push({ sourceId: a.sourceId, id: a.ids[turn] });
      }
      return out;
    }
  };
}

module.exports = { onAccounts };
