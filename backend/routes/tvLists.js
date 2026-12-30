/** /api/tv-lists: the signed-in user's own channel lists (My channels page). */
const express = require('express');
const os = require('os');
const logger = require('../config/logger');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const lists = require('../services/tvLists/lists');
const logins = require('../services/tvLists/logins');
const channels = require('../services/tvLists/channels');
const { bringOver, hasOldLogin } = require('../services/tvLists/bringOver');
const { available } = require('../services/tvLists/available');
const alwaysOn = require('../services/tvLists/alwaysOn');
const { feedsOf, feedsOfGuide } = require('../services/tvLists/feeds');
const listServer = require('../services/tvServer');
const { guideFor, programsFor, HOUR } = require('../services/tvLists/programs');

const router = express.Router();
router.use(authMiddleware, requireAuth);

const run = (work) => async (req, res) => {
  try {
    const answer = await work(req.user.id, req);
    if (req.method !== 'GET') listServer.changed(req.user.id);
    res.json(answer);
  } catch (err) {
    if (!(err instanceof lists.ListError)) logger.error(`[tv-lists] ${req.method} ${req.route.path}: ${err.message}`);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong' });
  }
};

/** Where a TV signs in: the list server if there is one, or else this one, never "localhost", which on a TV is the TV. */
function addresses(userId) {
  const small = listServer.addressesFor(userId);
  if (small.length) return small;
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

router.get('/', run(async (userId) => ({ lists: await lists.all(userId), addresses: addresses(userId), sent: listServer.statusFor(userId), oldLogin: await hasOldLogin(userId) })));
router.get('/sent', run(async (userId) => ({ sent: listServer.statusFor(userId) })));
router.post('/', run((userId, req) => lists.create(userId, req.body)));
router.post('/bring-over', run((userId) => bringOver(userId)));
router.get('/:id', run(async (userId, req) => {
  const list = await lists.get(userId, req.params.id);
  return { list, addresses: addresses(userId), channels: await withNow(await channels.ofList(list)) };
}));
router.get('/:id/guide', run(async (userId, req) => guideFor(await channels.ofList(await lists.get(userId, req.params.id)))));
router.patch('/:id', run((userId, req) => lists.update(userId, req.params.id, req.body)));
router.delete('/:id', run(async (userId, req) => { await lists.remove(userId, req.params.id); return { ok: true }; }));

router.post('/:id/logins', run(async (userId, req) => logins.add(await lists.get(userId, req.params.id), req.body)));
router.patch('/:id/logins/:loginId', run(async (userId, req) => logins.update(await lists.get(userId, req.params.id), req.params.loginId, req.body)));
router.delete('/:id/logins/:loginId', run(async (userId, req) => { await logins.remove(await lists.get(userId, req.params.id), req.params.loginId); return { ok: true }; }));

router.post('/:id/channels', run((userId, req) => channels.add(userId, req.params.id, req.body.channels)));
router.put('/:id/order', run(async (userId, req) => { await channels.reorder(userId, req.params.id, req.body.ids, req.body.move); return { ok: true }; }));
router.post('/:id/remove', run(async (userId, req) => ({ removed: await channels.removeMany(userId, req.params.id, req.body.ids) })));
router.post('/:id/category', run(async (userId, req) => ({ changed: await channels.setCategory(userId, req.params.id, req.body) })));
router.get('/:id/available', run(async (userId, req) => available(await lists.get(userId, req.params.id))));
router.get('/:id/always-on', run(async (userId, req) => {
  const list = await lists.get(userId, req.params.id);
  return req.query.genre ? { channels: await alwaysOn.channels(list, String(req.query.genre)) } : { genres: await alwaysOn.genres(userId) };
}));
router.get('/:id/available/feeds', run(async (userId, req) => feedsOfGuide(await lists.get(userId, req.params.id), String(req.query.key || ''))));
router.get('/:id/channels/:channelId/feeds', run(async (userId, req) => feedsOf(await lists.get(userId, req.params.id), req.params.channelId)));
router.patch('/:id/channels/:channelId', run(async (userId, req) => {
  await channels.update(userId, req.params.id, req.params.channelId, req.body);
  return { ok: true };
}));

module.exports = router;
