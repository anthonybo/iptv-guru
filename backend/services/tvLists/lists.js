/** The user's channel lists. A TV opens one with any of the list's logins (logins.js). */
const pg = require('../postgresService');
const logins = require('./logins');

const { ListError } = logins;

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

const COLUMNS = 'id, user_id, name, source_ids, created_at, updated_at';

const withLogins = async (rows) => {
  const by = await logins.ofLists(rows.map((l) => l.id));
  return rows.map((l) => ({ ...l, logins: by.get(l.id) }));
};

async function all(userId) {
  const { rows } = await pg.query(`
    SELECT ${COLUMNS}, (SELECT count(*)::int FROM tv_list_channels c WHERE c.list_id = l.id) AS channel_count
      FROM tv_lists l WHERE user_id = $1 ORDER BY id`, [userId]);
  return withLogins(rows);
}

async function get(userId, listId) {
  const { rows } = await pg.query(`SELECT ${COLUMNS} FROM tv_lists WHERE id = $1 AND user_id = $2`,
    [Number(listId) || 0, userId]);
  if (!rows[0]) throw new ListError('List not found', 404);
  return (await withLogins(rows))[0];
}

/** A new list with a login; `copyFrom` starts it with another list's channels. */
async function create(userId, { name, sourceIds, copyFrom } = {}) {
  const title = cleanName(name);
  const sources = await cleanSources(userId, sourceIds);
  const from = copyFrom ? await get(userId, copyFrom) : null;
  return pg.transaction(async (client) => {
    const { rows: [list] } = await client.query(`
      INSERT INTO tv_lists (user_id, name, source_ids)
      VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
      [userId, title, sources ?? from?.source_ids ?? null]);
    const login = await logins.add(list, {}, client);
    if (from) {
      await client.query(`
        INSERT INTO tv_list_channels (list_id, number, name, logo, category, epg_source_id, epg_channel_id, feeds, only_chosen)
        SELECT $1, number, name, logo, category, epg_source_id, epg_channel_id, feeds, only_chosen
          FROM tv_list_channels WHERE list_id = $2 ORDER BY number`, [list.id, from.id]);
    }
    return { ...list, logins: [login] };
  });
}

async function update(userId, listId, changes = {}) {
  const list = await get(userId, listId);
  const name = 'name' in changes ? cleanName(changes.name) : list.name;
  const sources = 'sourceIds' in changes ? await cleanSources(userId, changes.sourceIds) : list.source_ids;
  const { rows } = await pg.query(`
    UPDATE tv_lists SET name = $2, source_ids = $3, updated_at = now()
     WHERE id = $1 RETURNING ${COLUMNS}`, [list.id, name, sources]);
  return { ...rows[0], logins: list.logins };
}

async function remove(userId, listId) {
  const list = await get(userId, listId);
  await pg.query('DELETE FROM tv_lists WHERE id = $1', [list.id]);
}

/** The list a TV app signs in to, with the login it used, or null. */
async function byLogin(username, password) {
  if (typeof username !== 'string' || typeof password !== 'string') return null;
  const { rows } = await pg.query(`
    WITH used AS (UPDATE tv_list_logins SET last_used = now() WHERE username = $1 AND password = $2 RETURNING list_id, username, password)
    SELECT l.*, used.username, used.password FROM tv_lists l JOIN used ON used.list_id = l.id`,
    [username, password]);
  return rows[0] || null;
}

module.exports = { ListError, all, get, create, update, remove, byLogin };
