/** /api/tv-lists: the signed-in user's own channel lists (My channels page). */
const express = require('express');
const os = require('os');
const logger = require('../config/logger');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const lists = require('../services/tvLists/lists');
const channels = require('../services/tvLists/channels');
const { bringOver, hasOldLogin } = require('../services/tvLists/bringOver');
const { available } = require('../services/tvLists/available');
const { feedsOf } = require('../services/tvLists/feeds');
const { programsFor, HOUR } = require('../services/tvLists/programs');

const router = express.Router();
router.use(authMiddleware, requireAuth);

const run = (work) => async (req, res) => {
  try {
    res.json(await work(req.user.id, req));
  } catch (err) {
    if (!(err instanceof lists.ListError)) logger.error(`[tv-lists] ${req.method} ${req.route.path}: ${err.message}`);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong' });
  }
};

/** Where a TV reaches this server: never "localhost", which on a TV is the TV. */
function addresses() {
  const port = process.env.PORT || 5001;
  if (process.env.BASE_URL) return [process.env.BASE_URL.replace(/\/+$/, '')];
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => `http://${i.address}:${port}`);
}

/** Now and next for every channel, and whether its guide is real. */
async function withNow(rows) {
  const now = Date.now();
  const programs = await programsFor(rows, now, now + 12 * HOUR);
  return rows.map((c) => {
    const [first, second] = programs.get(c.id);
    const brief = (p) => p && { title: p.title, start: p.start, stop: p.stop };
    const real = Boolean(first && !first.placeholder);
    return { ...c, guide: real ? 'real' : c.epg_channel_id ? 'empty' : 'placeholder', now: real ? brief(first) : null, next: real ? brief(second) : null };
  });
}

router.get('/', run(async (userId) => ({ lists: await lists.all(userId), addresses: addresses(), oldLogin: await hasOldLogin(userId) })));
router.post('/', run((userId, req) => lists.create(userId, req.body)));
router.post('/bring-over', run((userId) => bringOver(userId)));
router.get('/:id', run(async (userId, req) => {
  const list = await lists.get(userId, req.params.id);
  return { list, addresses: addresses(), channels: await withNow(await channels.ofList(list)) };
}));
router.patch('/:id', run((userId, req) => lists.update(userId, req.params.id, req.body)));
router.delete('/:id', run(async (userId, req) => { await lists.remove(userId, req.params.id); return { ok: true }; }));

router.post('/:id/channels', run((userId, req) => channels.add(userId, req.params.id, req.body.channels)));
router.put('/:id/order', run(async (userId, req) => { await channels.reorder(userId, req.params.id, req.body.ids, req.body.move); return { ok: true }; }));
router.post('/:id/remove', run(async (userId, req) => ({ removed: await channels.removeMany(userId, req.params.id, req.body.ids) })));
router.post('/:id/category', run(async (userId, req) => ({ changed: await channels.setCategory(userId, req.params.id, req.body) })));
router.get('/:id/available', run(async (userId, req) => ({ channels: await available(await lists.get(userId, req.params.id)) })));
router.get('/:id/channels/:channelId/feeds', run(async (userId, req) => feedsOf(await lists.get(userId, req.params.id), req.params.channelId)));
router.patch('/:id/channels/:channelId', run(async (userId, req) => {
  await channels.update(userId, req.params.id, req.params.channelId, req.body);
  return { ok: true };
}));

module.exports = router;
