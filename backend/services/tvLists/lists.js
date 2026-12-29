/** The user's channel lists. One list = one Xtream login. */
const crypto = require('crypto');
const pg = require('../postgresService');

class ListError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// No letters or digits that look alike: these get typed with a TV remote.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const word = (n) => Array.from({ length: n }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');

const cleanName = (name) => {
  const s = String(name ?? '').trim().slice(0, 80);
  if (!s) throw new ListError('Give the list a name');
  return s;
};

/** Only accounts that are the user's own; empty = all of them. */
async function cleanSources(userId, sourceIds) {
  if (sourceIds == null) return null;
  if (!Array.isArray(sourceIds)) throw new ListError('sourceIds must be a list of accounts');
  if (!sourceIds.length) return null;
  const { rows } = await pg.query('SELECT id FROM iptv_sources WHERE user_id = $1 AND id = ANY($2::int[])',
    [userId, sourceIds.map(Number).filter(Number.isInteger)]);
  if (!rows.length) throw new ListError('None of those accounts are yours');
  return rows.map((r) => r.id);
}

const COLUMNS = 'id, user_id, name, username, password, source_ids, created_at, updated_at, last_used';

async function all(userId) {
  const { rows } = await pg.query(`
    SELECT ${COLUMNS}, (SELECT count(*)::int FROM tv_list_channels c WHERE c.list_id = l.id) AS channel_count
      FROM tv_lists l WHERE user_id = $1 ORDER BY id`, [userId]);
  return rows;
}

async function get(userId, listId) {
  const { rows } = await pg.query(`SELECT ${COLUMNS} FROM tv_lists WHERE id = $1 AND user_id = $2`,
    [Number(listId) || 0, userId]);
  if (!rows[0]) throw new ListError('List not found', 404);
  return rows[0];
}

/** A new list; `copyFrom` starts it with another list's channels. */
async function create(userId, { name, sourceIds, copyFrom } = {}) {
  const title = cleanName(name);
  const sources = await cleanSources(userId, sourceIds);
  const from = copyFrom ? await get(userId, copyFrom) : null;
  return pg.transaction(async (client) => {
    const { rows: [list] } = await client.query(`
      INSERT INTO tv_lists (user_id, name, username, password, source_ids)
      VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
      [userId, title, word(8), word(10), sources ?? from?.source_ids ?? null]);
    if (from) {
      await client.query(`
        INSERT INTO tv_list_channels (list_id, number, name, logo, category, epg_source_id, epg_channel_id, feeds, only_chosen)
        SELECT $1, number, name, logo, category, epg_source_id, epg_channel_id, feeds, only_chosen
          FROM tv_list_channels WHERE list_id = $2 ORDER BY number`, [list.id, from.id]);
    }
    return list;
  });
}

async function update(userId, listId, changes = {}) {
  const list = await get(userId, listId);
  const name = 'name' in changes ? cleanName(changes.name) : list.name;
  const sources = 'sourceIds' in changes ? await cleanSources(userId, changes.sourceIds) : list.source_ids;
  const password = changes.newPassword ? word(10) : list.password;
  const { rows } = await pg.query(`
    UPDATE tv_lists SET name = $2, source_ids = $3, password = $4, updated_at = now()
     WHERE id = $1 RETURNING ${COLUMNS}`, [list.id, name, sources, password]);
  return rows[0];
}

async function remove(userId, listId) {
  const list = await get(userId, listId);
  await pg.query('DELETE FROM tv_lists WHERE id = $1', [list.id]);
}

/** The list a TV app signs in to, or null. */
async function byLogin(username, password) {
  if (typeof username !== 'string' || typeof password !== 'string') return null;
  const { rows } = await pg.query(`
    UPDATE tv_lists SET last_used = now() WHERE username = $1 AND password = $2 RETURNING ${COLUMNS}`,
    [username, password]);
  return rows[0] || null;
}

module.exports = { ListError, all, get, create, update, remove, byLogin };
