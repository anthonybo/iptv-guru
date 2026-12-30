/** /api/ui-prefs/:key: what a login chose on a page (a theme, a view). Small values only. */
const express = require('express');
const logger = require('../config/logger');
const pg = require('../services/postgresService');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');

const KEY = /^[a-z]{1,40}\.[a-z]{1,40}$/i; // page.choice
const MOST = 2000;

const router = express.Router();
router.use(authMiddleware, requireAuth);
router.param('key', (req, res, next, key) => (KEY.test(key) ? next() : res.status(400).json({ error: 'Not a choice this app keeps' })));

const run = (work) => async (req, res) => {
  try { await work(req, res); } catch (err) {
    logger.error(`[ui-prefs] ${req.method} ${req.path}: ${err.message}`);
    res.status(500).json({ error: 'Something went wrong' });
  }
};

router.get('/:key', run(async (req, res) => {
  const { rows } = await pg.query('SELECT value FROM ui_prefs WHERE user_id = $1 AND key = $2', [req.user.id, req.params.key]);
  res.json({ value: rows[0]?.value ?? null });
}));

router.put('/:key', run(async (req, res) => {
  const value = req.body?.value ?? null;
  const json = JSON.stringify(value);
  if (value === null || json.length > MOST) return res.status(400).json({ error: 'That can’t be kept' });
  await pg.query(`INSERT INTO ui_prefs (user_id, key, value) VALUES ($1, $2, $3::jsonb)
    ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = now()`, [req.user.id, req.params.key, json]);
  return res.json({ value });
}));

module.exports = router;
