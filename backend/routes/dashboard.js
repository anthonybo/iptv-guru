/** /api/dashboard: the state of everything at a glance (services/dashboard). */
const express = require('express');
const logger = require('../config/logger');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const dashboard = require('../services/dashboard');

const router = express.Router();
router.use(authMiddleware, requireAuth);

const run = (work) => async (req, res) => {
  try { res.json(await work(req.user.id)); } catch (err) {
    logger.error(`[dashboard] ${req.path}: ${err.message}`);
    res.status(500).json({ error: 'Something went wrong' });
  }
};

router.get('/', run(dashboard.view));
router.get('/now', run(dashboard.now));
router.get('/accounts', run(dashboard.accounts));

module.exports = router;
