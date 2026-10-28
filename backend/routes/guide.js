/**
 * TV guide (Couch Focus). The page loads in chunks:
 *   GET /api/guide/lineup?hours=4            channels + listings from 1h ago to +hours
 *   GET /api/guide/programs?from=ISO&to=ISO  more listings as the user moves right
 *   GET /api/guide/feeds?source=&channel=    a channel's feeds, when it is watched
 * Optional market: &state=AZ&city=Phoenix. Responses are gzipped (the
 * listings carry descriptions; the app has no compression middleware because
 * it would buffer its event streams).
 */
const express = require('express');
const zlib = require('zlib');
const router = express.Router();
const logger = require('../config/logger');
const { authMiddleware } = require('../middleware/authMiddleware');
const guideService = require('../services/guideService');

router.use(authMiddleware);

function send(req, res, body) {
  const json = Buffer.from(JSON.stringify(body));
  res.set('Content-Type', 'application/json; charset=utf-8');
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.set('Content-Encoding', 'gzip');
    res.set('Vary', 'Accept-Encoding');
    return res.end(zlib.gzipSync(json, { level: 6 }));
  }
  return res.end(json);
}

const marketOf = (q) => (q.state ? { state: String(q.state).toUpperCase(), city: q.city || null } : undefined);

function handler(fn) {
  return async (req, res) => {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Sign in to see your guide' });
    try {
      send(req, res, await fn(userId, req.query));
    } catch (err) {
      logger.error(`[guide] ${req.path}: ${err.message}`);
      res.status(500).json({ error: err.message });
    }
  };
}

function buildLineup(userId, q) {
  const hours = Math.min(48, Math.max(1, parseFloat(q.hours) || 4));
  const now = Date.now();
  return guideService.getLineup(userId, {
    from: new Date(now - 60 * 60e3), to: new Date(now + hours * 3600e3), market: marketOf(q)
  });
}

// The first guide visit after a quiet spell read its pages from disk: 17-35 s
// several times on 2026-10-27, against 0.2-1.7 s warm, because the laptop's disk
// was saturated. Keep each user's last lineup in memory and rebuild it in the
// background every few minutes: a visit gets the copy at once, and the rebuild
// keeps the guide's database pages warm. A copy is at most a few minutes old;
// the page asks for later listings itself as the clock moves.
const LINEUP_FRESH_MS = 60e3;          // served as is
const LINEUP_STALE_MS = 30 * 60e3;     // served at once while a rebuild runs
const LINEUP_WARM_MS = 4 * 60e3;       // background rebuild interval
const LINEUP_IDLE_MS = 12 * 3600e3;    // forget a lineup nobody opened for this long
const lineups = new Map();             // key -> { userId, q, body, at, usedAt, pending }

function rebuild(entry) {
  if (!entry.pending) {
    entry.pending = buildLineup(entry.userId, entry.q)
      .then((body) => { entry.body = body; entry.at = Date.now(); return body; })
      .finally(() => { entry.pending = null; });
  }
  return entry.pending;
}

function cachedLineup(userId, q) {
  const key = [userId, q.hours || '', q.state || '', q.city || ''].join('|');
  let entry = lineups.get(key);
  if (!entry) lineups.set(key, entry = { userId, q: { hours: q.hours, state: q.state, city: q.city } });
  entry.usedAt = Date.now();
  const age = entry.body ? Date.now() - entry.at : Infinity;
  if (age < LINEUP_FRESH_MS) return entry.body;
  if (age < LINEUP_STALE_MS) {
    rebuild(entry).catch((err) => logger.warn(`[guide] background lineup rebuild failed: ${err.message}`));
    return entry.body;
  }
  return rebuild(entry);
}

setInterval(() => {
  for (const [key, entry] of lineups) {
    if (Date.now() - entry.usedAt > LINEUP_IDLE_MS) { lineups.delete(key); continue; }
    rebuild(entry).catch((err) => logger.warn(`[guide] background lineup rebuild failed: ${err.message}`));
  }
}, LINEUP_WARM_MS).unref();

router.get('/lineup', handler((userId, q) => cachedLineup(userId, q)));

// After a restart the cache is empty, and the first guide visit paid the full
// cold build (7.9 s measured). Build the two lineups the app asks for (the
// guide's 4 hours, the Watch page's 3) for every user with a guide, once the
// server has settled; the warm timer above keeps them fresh from then on.
const postgresService = require('../services/postgresService');
setTimeout(async () => {
  try {
    const { rows } = await postgresService.query('SELECT DISTINCT user_id FROM epg_guide_channels');
    for (const { user_id: userId } of rows) {
      for (const hours of ['4', '3']) await cachedLineup(userId, { hours });
    }
    if (rows.length) logger.info(`[guide] lineups built at startup for ${rows.length} user(s)`);
  } catch (err) {
    logger.warn(`[guide] startup lineup build failed: ${err.message}`);
  }
}, 45e3).unref();

router.get('/programs', handler((userId, q) => {
  const from = new Date(q.from), to = new Date(q.to);
  if (isNaN(from) || isNaN(to) || to <= from || to - from > 24 * 3600e3) {
    throw new Error('from/to must be ISO times less than 24 hours apart');
  }
  return guideService.getPrograms(userId, { from, to, market: marketOf(q) });
}));

router.get('/feeds', handler(async (userId, q) => ({
  feeds: await guideService.getFeeds(userId, String(q.source || ''), String(q.channel || ''))
})));

module.exports = router;
