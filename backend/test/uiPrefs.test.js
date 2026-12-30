/** /api/ui-prefs: a login's choices come back to that login only, and only small ones are kept. */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb'); // never the live database
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const auth = require('../middleware/authMiddleware');
const pg = require('../services/postgresService');

const ME = 994501, OTHER = 994502;
auth.authMiddleware = (req, res, next) => { const id = Number(req.headers['x-user']); if (id) req.user = { id }; next(); };
auth.requireAuth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'no' }));
let server, base;
const ask = async (user, key, value) => {
  const r = await fetch(`${base}/${encodeURIComponent(key)}`, { headers: { 'x-user': String(user), 'content-type': 'application/json' }, ...(value !== undefined && { method: 'PUT', body: JSON.stringify({ value }) }) });
  return [r.status, (await r.json()).value];
};
const cleanup = () => pg.query('DELETE FROM users WHERE id = ANY($1)', [[ME, OTHER]]);

before(async () => {
  await cleanup();
  for (const id of [ME, OTHER]) await pg.query("INSERT INTO users (id, username, email, password_hash) VALUES ($1, $2, $2, 'x')", [id, `pref${id}`]);
  const app = express().use(express.json()).use('/', require('../routes/uiPrefs'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await cleanup(); await pg.pool.end(); });

test('a choice is kept, changed, and seen only by its own login', async () => {
  assert.deepEqual(await ask(ME, 'storage.view'), [200, null]);
  assert.deepEqual(await ask(ME, 'storage.view', 'map'), [200, 'map']);
  assert.deepEqual(await ask(ME, 'storage.view', 'rings'), [200, 'rings']);
  assert.deepEqual(await ask(ME, 'storage.view'), [200, 'rings']);
  assert.deepEqual(await ask(OTHER, 'storage.view'), [200, null]);
});

test('nothing without a login, an odd key, an empty or a large value', async () => {
  assert.equal((await ask(0, 'storage.view'))[0], 401);
  assert.equal((await ask(ME, 'not a key'))[0], 400);
  assert.equal((await ask(ME, 'storage.view', null))[0], 400);
  assert.equal((await ask(ME, 'storage.view', 'x'.repeat(3000)))[0], 400);
  assert.deepEqual(await ask(ME, 'storage.view'), [200, 'rings']);
});
