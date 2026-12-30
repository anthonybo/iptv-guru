/** A list's TV logins: as many as there are TVs or people using it. All of them show the same channels. */
const crypto = require('crypto');
const pg = require('../postgresService');

class ListError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// No letters or digits that look alike: these get typed with a TV remote.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const word = (n) => Array.from({ length: n }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');

/** It becomes part of web addresses, so plain characters only. */
function clean(what, value, min) {
  const s = String(value ?? '').trim();
  if (s.length < min || s.length > 40) throw new ListError(`The ${what} needs ${min} to 40 characters`);
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(s)) throw new ListError(`The ${what} can have letters, numbers, dots, dashes and underscores, and starts with a letter or number`);
  // these start other addresses on this server
  if (what === 'username' && ['api', 'stream', 'live'].includes(s.toLowerCase())) throw new ListError('Pick another username');
  return s;
}
const cleanAll = (given) => ({
  ...('name' in given && { name: String(given.name ?? '').trim().slice(0, 60) }),
  ...('username' in given && { username: clean('username', given.username, 3) }),
  ...('password' in given && { password: clean('password', given.password, 4) })
});
const orTaken = (err) => { throw err.code === '23505' ? new ListError('That username is taken') : err; };

const COLUMNS = 'id, name, username, password, created_at, last_used';

/** List id -> its logins, oldest first. */
async function ofLists(listIds) {
  const { rows } = await pg.query(`SELECT list_id, ${COLUMNS} FROM tv_list_logins WHERE list_id = ANY($1::int[]) ORDER BY id`, [listIds]);
  const by = new Map(listIds.map((id) => [id, []]));
  for (const { list_id: listId, ...login } of rows) by.get(listId).push(login);
  return by;
}

/** A new login; what isn't given is made up. */
async function add(list, given = {}, db = pg) {
  const { name = '', username = word(8), password = word(10) } = cleanAll(given);
  const { rows } = await db.query(`INSERT INTO tv_list_logins (list_id, name, username, password) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
    [list.id, name, username, password]).catch(orTaken);
  return rows[0];
}

async function update(list, loginId, given = {}) {
  const { name = null, username = null, password = null } = cleanAll(given);
  const { rows } = await pg.query(`
    UPDATE tv_list_logins SET name = COALESCE($3, name), username = COALESCE($4, username), password = COALESCE($5, password)
     WHERE id = $1 AND list_id = $2 RETURNING ${COLUMNS}`, [Number(loginId) || 0, list.id, name, username, password]).catch(orTaken);
  if (!rows[0]) throw new ListError('Login not found', 404);
  return rows[0];
}

/** A list keeps at least one, or no TV could open it. */
async function remove(list, loginId) {
  await pg.transaction(async (client) => {
    const { rows } = await client.query('SELECT id FROM tv_list_logins WHERE list_id = $1 FOR UPDATE', [list.id]);
    if (!rows.some((r) => r.id === Number(loginId))) throw new ListError('Login not found', 404);
    if (rows.length === 1) throw new ListError('A list needs at least one login');
    await client.query('DELETE FROM tv_list_logins WHERE id = $1', [Number(loginId)]);
  });
}

module.exports = { ListError, ofLists, add, update, remove };
