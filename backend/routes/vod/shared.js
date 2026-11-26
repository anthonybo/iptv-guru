// Shared helpers for the VOD browse/detail routes (routes/vod.js and the
// handler modules in routes/vod/).
const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const aiLlmCache = require('../../services/aiLlmCache');
const { classifySourceHealth } = require('../../utils/sourceHealth');

/**
 * Stamps each per-source row on a detail response with a `health` object
 * ({status,label,reason,playable}). Without it the UI can only tell an
 * expired / throttled / failing account apart from a working one *after*
 * playback has already failed, which is exactly the wrong time.
 */
const withSourceHealth = (rows) => {
  const now = Date.now();
  return (rows || []).map((r) => ({ ...r, health: classifySourceHealth(r, now) }));
};


// The /genres aggregate (dedup canonical ids across the user's sources, then
// unnest + group genres) is heavy — tens of seconds on a large catalog — and
// genres change only as enrichment slowly adds titles. So we serve it from a
// persistent cache and recompute it in the BACKGROUND on a dedicated
// no-statement-timeout connection, never blocking (or timing out) the request.
const GENRES_CACHE_TTL_S = 6 * 60 * 60;
const genresInFlight = new Set();

async function computeGenresInBackground(kind, userId, sql) {
  const key = `${kind}:${userId}`;
  if (genresInFlight.has(key)) return; // already computing
  genresInFlight.add(key);
  let client;
  try {
    client = await postgresService.pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL statement_timeout = 0'); // this aggregate legitimately takes a while
    const r = await client.query(sql, [userId]);
    await client.query('COMMIT');
    await aiLlmCache.set('vod_genres', key, r.rows, GENRES_CACHE_TTL_S);
    logger.info(`[VOD genres] cached ${r.rows.length} genres for ${key}`);
  } catch (e) {
    try { if (client) await client.query('ROLLBACK'); } catch (_) {}
    logger.warn(`[VOD genres] background compute failed for ${key}: ${e.message}`);
  } finally {
    if (client) client.release();
    genresInFlight.delete(key);
  }
}

const PAGE_DEFAULT = 30;
const PAGE_MAX = 100;

// Encode/decode a keyset-pagination cursor. We pack the two values
// the sort uses (a sort key + the group id) into a base64-URL string
// so the client treats it as opaque. Keeping it opaque means we can
// change the cursor format later without breaking the client.
function encodeCursor(sortKey, id) {
  const raw = JSON.stringify({ k: sortKey, i: id });
  return Buffer.from(raw, 'utf8').toString('base64url');
}
function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const json = Buffer.from(String(cursor), 'base64url').toString('utf8');
    const obj = JSON.parse(json);
    if (obj && obj.k != null && obj.i != null) return obj;
  } catch (_) { /* ignore */ }
  return null;
}

// Shared helper to scope a query to "movies/series belonging to a
// source this user owns." All VOD reads go through this.
const userSourcesScope = `
  source_id IN (
    SELECT id FROM iptv_sources WHERE user_id = $1
  )
`;


module.exports = {
  withSourceHealth,
  GENRES_CACHE_TTL_S,
  genresInFlight,
  computeGenresInBackground,
  PAGE_DEFAULT,
  PAGE_MAX,
  encodeCursor,
  decodeCursor,
  userSourcesScope,
};
