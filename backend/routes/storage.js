/** /api/storage: what the app keeps and how big it is (services/storage). */
const express = require('express');
const logger = require('../config/logger');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const storage = require('../services/storage');

const router = express.Router();
router.use(authMiddleware, requireAuth);

const run = (work) => async (req, res) => {
  try { res.json(await work(req.user.id, req) ?? { ok: true }); } catch (err) {
    if (!err.status) logger.error(`[storage] ${req.method} ${req.path}: ${err.message}`);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong' });
  }
};

router.get('/', run((userId) => storage.view(userId)));
router.get('/tv-server', run((userId) => storage.elsewhere(userId)));
router.get('/clean', run((userId) => storage.progress(userId)));
router.post('/clean', run((userId) => storage.clean(userId)));
router.put('/auto', run((userId, req) => storage.setAuto(userId, req.body.on)));

module.exports = router;
