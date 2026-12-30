/** /api/tv-server: the computer that serves the channel lists to TVs (services/tvServer). */
const express = require('express');
const logger = require('../config/logger');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const tvServer = require('../services/tvServer');

const router = express.Router();
router.use(authMiddleware, requireAuth);

const run = (work) => async (req, res) => {
  try { res.json(await work(req.user.id, req)); } catch (err) {
    if (!err.status) logger.error(`[tv-server] ${err.message}`);
    res.status(err.status || 500).json({ error: err.message });
  }
};

router.get('/', run((userId, req) => tvServer.view(userId, { ask: req.query.ask !== '0' })));
router.get('/log', run(async (userId) => ({ log: await tvServer.log(userId) })));
router.post('/:action', run((userId, req) => ({ job: tvServer.act(userId, req.params.action, req.body) })));

module.exports = router;
