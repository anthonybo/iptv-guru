// Movies & TV home (2026-11-25): the billboard's rows, Continue Watching and
// My List. Mounted by routes/vod.js.
//
//   GET    /home?kind=movie|series|all   rows of titles that play
//   POST   /progress                     where the player is (every ~15 s)
//   GET    /progress/:itemId             where to resume
//   DELETE /progress/:itemId             "Remove from Continue Watching"
//   GET    /list                         My List
//   PUT    /list/:itemId  DELETE /list/:itemId
const express = require('express');
const router = express.Router();
const logger = require('../../config/logger');
const pg = require('../../services/postgresService');
const { requireAuth } = require('../../middleware/authMiddleware');
const { catalogPage } = require('./catalogQuery');
const { SERVICES, builtAt } = require('../../services/vodServiceRows');
const { COLLECTIONS } = require('../../services/vodCollections');

const ROW = 20;
// Catalog rows are served from the last build and rebuilt in the background once older than
// this; progress and list are always fresh. The last build is kept in vod_home_cache
// (migration 082) so a server restart doesn't make the next visit wait: on 2026-11-26 a cold
// build took 27 s for movies and 96 s for shows (each query waiting on disk while the laptop
// swapped; warm, the same queries take 50 ms).
const HOME_TTL_MS = 10 * 60 * 1000;
// Bump when the rows a build produces change, so saved builds from older code are rebuilt.
const ROWS_VERSION = 4;
const GENRES = { movie: ['Action', 'Comedy', 'Thriller', 'Horror', 'Science Fiction', 'Animation', 'Drama', 'Crime', 'Documentary', 'Family', 'Romance'],
  series: ['Drama', 'Comedy', 'Crime', 'Documentary', 'Action', 'Animation', 'Reality-TV', 'Mystery', 'Family', 'Science Fiction'] };
// At most this many row queries at once (a home page is ~40 of them; the pool is shared).
const PARALLEL = 4;
async function limited(fns) {
  const out = new Array(fns.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, fns.length) }, async () => {
    while (next < fns.length) { const i = next++; try { out[i] = { status: 'fulfilled', value: await fns[i]() }; } catch (e) { out[i] = { status: 'rejected', reason: e }; } }
  }));
  return out;
}
const cache = new Map(); // `${userId}:${kind}` -> { at, rows }
// Express 4 doesn't catch a rejected async handler, and an unhandled rejection exits the
// server (config/server/processHandlers.js), cutting every stream: answer 500 instead.
const safe = (label, fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    logger.warn(`[vod-${label}] ${e.message}`);
    if (!res.headersSent) res.status(500).json({ success: false, error: e.message });
  }
};
const KIND_OF = (id) => (/^(s|ss):/.test(id) ? 'series' : 'movie');
const validId = (id) => /^(m|ms|s|ss):\d+$/.test(String(id || ''));

const building = new Map(); // key -> the build in progress, so concurrent visits share it

async function catalogRows(userId, kind) {
  const key = `${userId}:${kind}`;
  let hit = cache.get(key);
  if (!hit) {
    const r = await pg.query('SELECT rows, built_at FROM vod_home_cache WHERE user_id = $1 AND kind = $2 AND version = $3', [userId, kind, ROWS_VERSION]);
    if (r.rows[0]) { hit = { at: new Date(r.rows[0].built_at).getTime(), rows: r.rows[0].rows }; cache.set(key, hit); }
  }
  if (!hit) return rebuildRows(userId, kind); // never built: this visit waits once
  // Stale once older than the TTL or than the last rebuild of the service rows it shows: still served, rebuilt behind.
  const servicesAt = Math.max(builtAt.get(`${userId}:movie`) || 0, builtAt.get(`${userId}:series`) || 0);
  if (Date.now() - hit.at >= HOME_TTL_MS || hit.at <= servicesAt) rebuildRows(userId, kind).catch((e) => logger.warn(`[vod-home] rebuild failed: ${e.message}`));
  return hit.rows;
}

function rebuildRows(userId, kind) {
  const key = `${userId}:${kind}`;
  if (!building.has(key)) building.set(key, buildRows(userId, kind).finally(() => building.delete(key)));
  return building.get(key);
}

async function buildRows(userId, kind) {
  const key = `${userId}:${kind}`;
  if (kind === 'all') {
    // Copied rows are as old as their build, not this one: stamped fresh, stale rows lived 2 TTLs.
    const rows = await homeRows(userId);
    const at = Math.min(...['movie', 'series'].map((k) => cache.get(`${userId}:${k}`)?.at ?? Date.now()));
    return saveRows(userId, kind, rows, at);
  }
  // Movies or TV shows alone name the row without the kind ("Netflix"); Home uses titleAll ("Netflix TV shows").
  const label = (k, movie, show) => (k === 'movie' ? movie : show).replace(/ (movies|TV shows)$/, '');
  const full = (k, movie, show) => (k === 'movie' ? movie : show);
  // A row whose query fails gives null items, and keeps what the last build showed for it.
  const page = (k, q) => catalogPage(k, userId, { pageSize: ROW, ...q }, { extras: true })
    .then((p) => p.items.filter((t) => t.poster_url).map((t) => ({ ...t, kind: k })))
    .catch((e) => { logger.warn(`[vod-home] row failed: ${e.message}`); return null; });
  const before = new Map((cache.get(key)?.rows || []).map((r) => [r.key, r]));
  const jobs = [];
  for (const k of [kind]) {
    const year = new Date().getFullYear();
    jobs.push(() => page(k, { sort: 'recent' }).then((items) => ({ key: `new-${k}`, title: label(k, 'New movies on your accounts', 'New TV shows on your accounts'), titleAll: full(k, 'New movies on your accounts', 'New TV shows on your accounts'), items, see: { kind: k, sort: 'recent' } })));
    jobs.push(() => page(k, { sort: 'popular', yearFrom: year - 3 }).then((items) => ({ key: `popular-${k}`, title: label(k, 'Popular movies on your accounts', 'Popular TV shows on your accounts'), titleAll: full(k, 'Popular movies on your accounts', 'Popular TV shows on your accounts'), note: 'Carried by the most of your accounts, last 3 years', items, see: { kind: k, sort: 'popular', yearFrom: year - 3 } })));
    for (const [id, c] of Object.entries(COLLECTIONS)) {
      if (c.kind === k) jobs.push(() => page(k, { collection: id, sort: c.sort || 'popular' }).then((items) => ({ key: `col-${k}-${id}`, title: c.name, note: c.note, items, see: { kind: k, collection: id, sort: c.sort || 'popular' } })));
    }
    for (const s of SERVICES) jobs.push(() => page(k, { service: s.name, sort: 'recent' }).then((items) => ({ key: `svc-${k}-${s.name}`, title: label(k, `${s.name} movies`, `${s.name} TV shows`), titleAll: full(k, `${s.name} movies`, `${s.name} TV shows`), service: s.name, items, see: { kind: k, service: s.name } })));
    for (const g of GENRES[k]) jobs.push(() => page(k, { genre: g, sort: 'recent' }).then((items) => ({ key: `genre-${k}-${g}`, title: label(k, `${g} movies`, `${g} TV shows`), titleAll: full(k, `${g} movies`, `${g} TV shows`), items, see: { kind: k, genre: g } })));
  }
  const settled = await limited(jobs);
  const rows = settled.filter((x) => x.status === 'fulfilled')
    .map((x) => (x.value.items ? x.value : before.get(x.value.key)))
    .filter((r) => r && r.items.length >= 4);
  return saveRows(userId, kind, rows);
}

/**
 * Home (both kinds) from the movie and TV-show rows as they are, not a third set of the same
 * ~40 queries (2026-11-26 review: the 'all' build repeated every one of them).
 */
async function homeRows(userId) {
  const [movies, shows] = await Promise.all([catalogRows(userId, 'movie'), catalogRows(userId, 'series')]);
  // With both kinds, alternate movie and show rows of the same sort so neither buries the other.
  return [...movies, ...shows].map((r) => ({ ...r, title: r.titleAll || r.title })).sort((a, b) => order(a) - order(b));
}

async function saveRows(userId, kind, rows, at = Date.now()) {
  const key = `${userId}:${kind}`;
  cache.set(key, { at, rows });
  await pg.query(
    `INSERT INTO vod_home_cache (user_id, kind, version, rows, built_at) VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0))
     ON CONFLICT (user_id, kind) DO UPDATE SET version = EXCLUDED.version, rows = EXCLUDED.rows, built_at = EXCLUDED.built_at`,
    [userId, kind, ROWS_VERSION, JSON.stringify(rows), at]).catch((e) => logger.warn(`[vod-home] could not save rows: ${e.message}`));
  return rows;
}
const ORDER = ['new', 'popular', 'col', 'svc', 'genre'];
const order = (r) => ORDER.indexOf(r.key.split('-')[0]) * 2 + (r.key.includes('series') ? 1 : 0);

async function continueRow(userId, kind) {
  const r = await pg.query(
    `SELECT item_id AS id, kind, title, still_url, episode_id, season, episode, position_s, duration_s, updated_at
       FROM vod_progress WHERE user_id = $1 AND NOT finished AND ($2 = 'all' OR kind = $2)
      ORDER BY updated_at DESC LIMIT 20`, [userId, kind]);
  return r.rows;
}

async function listRow(userId, kind) {
  // m:/s: ids are matched titles (movies / series); ms:/ss: ids are titles with no match yet,
  // known only by the catalog row of the copy that represents them (rep_stream_id).
  const r = await pg.query(
    `SELECT l.item_id AS id, l.kind,
            COALESCE(m.title, s.title, cm.title, cs.title) AS title,
            COALESCE(m.poster_url, s.poster_url, cm.poster_url, cs.poster_url) AS poster_url,
            COALESCE(m.backdrop_url, s.backdrop_url) AS backdrop_url, left(COALESCE(m.overview, s.overview), 320) AS overview,
            COALESCE(m.year, s.year, cm.year, cs.year) AS year
       FROM vod_list l
       LEFT JOIN movies m ON l.item_id LIKE 'm:%' AND m.id = split_part(l.item_id, ':', 2)::bigint
       LEFT JOIN series s ON l.item_id LIKE 's:%' AND s.id = split_part(l.item_id, ':', 2)::bigint
       LEFT JOIN vod_catalog_movies cm ON l.item_id LIKE 'ms:%' AND cm.user_id = l.user_id AND cm.rep_stream_id = split_part(l.item_id, ':', 2)::bigint
       LEFT JOIN vod_catalog_series cs ON l.item_id LIKE 'ss:%' AND cs.user_id = l.user_id AND cs.rep_stream_id = split_part(l.item_id, ':', 2)::bigint
      WHERE l.user_id = $1 AND ($2 = 'all' OR l.kind = $2) ORDER BY l.added_at DESC`, [userId, kind]);
  return r.rows;
}

router.get('/home', requireAuth, async (req, res) => {
  try {
    const kind = ['movie', 'series', 'all'].includes(req.query.kind) ? req.query.kind : 'all';
    const [rows, cont, list] = await Promise.all([catalogRows(req.user.id, kind), continueRow(req.user.id, kind), listRow(req.user.id, kind)]);
    res.json({ success: true, continue: cont, list, rows });
  } catch (e) {
    logger.error(`[vod-home] ${e.message}`);
    res.status(500).json({ success: false, error: e.message });
  }
});

router.post('/progress', requireAuth, async (req, res) => {
  const b = req.body || {};
  if (!validId(b.itemId)) return res.status(400).json({ success: false, error: 'itemId must look like m:12 or s:5' });
  const pos = Math.max(0, Math.round(Number(b.position) || 0));
  const dur = Number(b.duration) > 0 ? Math.round(Number(b.duration)) : null;
  // 95% in, or within the last 5 minutes of something long enough for that to mean the
  // credits, counts as watched: it leaves Continue Watching. (A 4-minute short isn't done at 10 s.)
  const finished = !!dur && (pos >= dur * 0.95 || (dur >= 20 * 60 && dur - pos < 300));
  try {
    await pg.query(
      `INSERT INTO vod_progress (user_id, item_id, kind, episode_id, season, episode, position_s, duration_s, title, still_url, finished, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now())
       ON CONFLICT (user_id, item_id) DO UPDATE SET episode_id = EXCLUDED.episode_id, season = EXCLUDED.season, episode = EXCLUDED.episode,
         position_s = EXCLUDED.position_s, duration_s = EXCLUDED.duration_s, title = COALESCE(EXCLUDED.title, vod_progress.title),
         still_url = COALESCE(EXCLUDED.still_url, vod_progress.still_url), finished = EXCLUDED.finished, updated_at = now()`,
      [req.user.id, b.itemId, KIND_OF(b.itemId), b.episodeId != null ? String(b.episodeId) : null, b.season != null && Number.isFinite(+b.season) ? +b.season : null,
        b.episode != null && Number.isFinite(+b.episode) ? +b.episode : null, pos, dur, b.title ? String(b.title).slice(0, 300) : null, b.still ? String(b.still).slice(0, 1000) : null, finished]);
    res.json({ success: true, finished });
  } catch (e) {
    logger.warn(`[vod-progress] ${e.message}`);
    res.status(500).json({ success: false, error: e.message });
  }
});

router.get('/progress/:itemId', requireAuth, safe('progress', async (req, res) => {
  if (!validId(req.params.itemId)) return res.status(400).json({ success: false, error: 'Invalid id' });
  const r = await pg.query('SELECT episode_id, season, episode, position_s, duration_s, finished FROM vod_progress WHERE user_id = $1 AND item_id = $2', [req.user.id, req.params.itemId]);
  res.json({ success: true, progress: r.rows[0] || null });
}));

router.delete('/progress/:itemId', requireAuth, safe('progress', async (req, res) => {
  await pg.query('DELETE FROM vod_progress WHERE user_id = $1 AND item_id = $2', [req.user.id, req.params.itemId]);
  res.json({ success: true });
}));

router.get('/list', requireAuth, safe('list', async (req, res) => res.json({ success: true, list: await listRow(req.user.id, 'all') })));
router.put('/list/:itemId', requireAuth, safe('list', async (req, res) => {
  if (!validId(req.params.itemId)) return res.status(400).json({ success: false, error: 'Invalid id' });
  await pg.query('INSERT INTO vod_list (user_id, item_id, kind) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [req.user.id, req.params.itemId, KIND_OF(req.params.itemId)]);
  res.json({ success: true });
}));
router.delete('/list/:itemId', requireAuth, safe('list', async (req, res) => {
  await pg.query('DELETE FROM vod_list WHERE user_id = $1 AND item_id = $2', [req.user.id, req.params.itemId]);
  res.json({ success: true });
}));

module.exports = router;
// The next visit still gets the saved rows at once, and rebuilds them behind.
module.exports.forgetHome = (userId) => { for (const [k, v] of cache) if (k.startsWith(`${userId}:`)) v.at = 0; };
