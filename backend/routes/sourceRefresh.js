/**
 * Server-side source refreshes (services/sourceRefreshJobs.js).
 *   POST /api/source-refresh            { mode: all|channels|movies|series, sourceIds?, scope? }
 *   GET  /api/source-refresh/status     the running run and the last few
 *   GET  /api/source-refresh/:id/results  per-account outcomes
 *   POST /api/source-refresh/:id/cancel
 */
const express = require('express');
const router = express.Router();
const logger = require('../config/logger');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const jobs = require('../services/sourceRefreshJobs');

router.use(authMiddleware, requireAuth);

const handle = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    logger.warn(`[sourceRefresh] ${req.method} ${req.path}: ${err.message}`);
    res.status(400).json({ error: err.message });
  }
};

router.post('/', handle(async (req) => {
  const { mode, sourceIds, scope } = req.body || {};
  const { run, alreadyRunning } = await jobs.start(req.user.id, { mode, sourceIds, scope });
  return { run, alreadyRunning: Boolean(alreadyRunning) };
}));

router.get('/status', handle((req) => jobs.getStatus(req.user.id)));

router.get('/:id/results', handle(async (req) => ({ results: await jobs.getResults(req.user.id, Number(req.params.id)) })));

router.post('/:id/cancel', handle(async (req) => ({ cancelled: await jobs.cancel(req.user.id, Number(req.params.id)) })));

module.exports = router;
