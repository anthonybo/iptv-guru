/** /api/epg-sources: the EPG page's guide sources (services/guideSources). */
const express = require('express');
const logger = require('../config/logger');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const sources = require('../services/guideSources');
const { getStatus } = require('../services/epgSyncService');

const router = express.Router();
router.use(authMiddleware, requireAuth);

const run = (work) => async (req, res) => {
  try { res.json(await work(req.user.id, req) ?? { ok: true }); } catch (err) {
    if (!err.status) logger.error(`[guide sources] ${req.method} ${req.route.path}: ${err.message}`);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong' });
  }
};

router.get('/', run(async (userId) => { const [list, options, sync] = await Promise.all([sources.list(userId), sources.options(userId), getStatus()]); return { sources: list, options, sync }; }));
router.post('/', run((userId, req) => sources.add(userId, req.body)));
router.post('/check', run((userId, req) => {
  const gone = new AbortController(); // closed before it was read: stop the download
  req.res.on('close', () => gone.abort());
  return sources.check(userId, req.body.url, gone.signal);
}));
router.post('/:id/refresh', run((_userId, req) => { sources.refresh(req.params.id === 'all' ? null : req.params.id); }));
router.patch('/:id', run((userId, req) => sources.update(userId, req.params.id, req.body)));
router.delete('/:id', run((userId, req) => sources.remove(userId, req.params.id)));

module.exports = router;
