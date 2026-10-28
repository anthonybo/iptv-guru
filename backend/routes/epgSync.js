/**
 * Background EPG sync: status for the sidebar indicator, and "Update now".
 */
const express = require('express');
const router = express.Router();
const logger = require('../config/logger');
const { authMiddleware } = require('../middleware/authMiddleware');
const epgSyncService = require('../services/epgSyncService');

router.use(authMiddleware);

router.get('/status', async (req, res) => {
  try {
    res.json(await epgSyncService.getStatus());
  } catch (err) {
    logger.error(`[epgSync] status: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.post('/run', (req, res) => {
  try {
    res.status(202).json({ started: true, ...epgSyncService.startSync({ force: !!req.body?.force }) });
  } catch (err) {
    logger.error(`[epgSync] start: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
