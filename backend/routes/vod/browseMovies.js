// VOD catalog status, genres, categories and the movie browse list (mounted by routes/vod.js).
const express = require('express');
const router = express.Router();
const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const { requireAuth } = require('../../middleware/authMiddleware');
const vodCatalog = require('../../services/vodCatalogService');
const { PAGE_DEFAULT, PAGE_MAX, encodeCursor, decodeCursor } = require('./shared');
const { catalogPage } = require('./catalogQuery');

/**
 * GET /api/vod/genres?kind=movie|series
 *
 * Returns canonical genres (from TMDB enrichment) with per-genre row
 * counts. Cross-source — unlike `/categories` which lists each
 * provider's own bucket strings, this is the union of `movies.genres`
 * / `series.genres` text[] columns scoped to the user's sources.
 *
 * Backed by the GIN index on the genres column so the per-genre
 * COUNT is fast even at scale.
 */
// The browse catalogs' rebuild state, for the sidebar's Catalog indicator.
router.get('/catalog/status', requireAuth, async (req, res) => {
  try {
    res.json({ catalogs: await vodCatalog.getStatus(req.user.id) });
  } catch (err) {
    logger.error(`[vod] catalog status: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

// Stop a running catalog rebuild (it rolls back; the catalog stays as it was).
router.post('/catalog/:kind/cancel', requireAuth, async (req, res) => {
  try {
    res.json(await vodCatalog.cancelBuild(req.user.id, req.params.kind));
  } catch (err) {
    logger.error(`[vod] catalog cancel: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.get('/genres', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const kind = req.query.kind === 'series' ? 'series' : 'movie';

    // Both kinds are served straight from the precomputed catalog's
    // genres_json (built at refresh time), so this is a trivial meta read
    // — no full-table unnest, no background compute, no caching needed.
    // getGenres self-heals if the catalog predates genres_json. A brand
    // new (unbuilt) catalog returns [] and ensureFresh kicks off the
    // first build in the background.
    vodCatalog.ensureFresh(userId, kind);
    const genres = await vodCatalog.getGenres(userId, kind);
    res.json({ success: true, genres });
  } catch (error) {
    logger.error(`[VOD genres] failed: ${error.message}`);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/vod/categories?kind=movie
 * Returns the per-source category list, grouped by source name
 * so the UI can render category groups under each provider.
 */
router.get('/categories', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const kind = req.query.kind === 'series' ? 'series' : 'movie';

    const { rows } = await postgresService.query(
      `SELECT
         vc.id,
         vc.source_id,
         s.name AS source_name,
         s.nickname AS source_nickname,
         vc.provider_category_id,
         vc.name,
         vc.parent_id
       FROM vod_categories vc
       JOIN iptv_sources s ON s.id = vc.source_id
       WHERE s.user_id = $1 AND vc.kind = $2
       ORDER BY COALESCE(s.nickname, s.name), vc.name`,
      [userId, kind]
    );

    res.json({ success: true, kind, categories: rows });
  } catch (error) {
    logger.error(`[VOD categories] failed: ${error.message}`);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/vod/movies
 * Query params:
 *   search       — fuzzy match on title (trgm)
 *   sourceId     — restrict to one provider
 *   categoryId   — provider category to filter by (only meaningful with sourceId)
 *   page         — 1-indexed
 *   pageSize     — default 50, max 200
 *   sort         — recent | title | rating (default: recent)
 *
 * Response:
 *   {
 *     success, page, pageSize, total,
 *     movies: [{
 *       id,                   // canonical movies.id when enriched, else "ms:<movie_streams.id>"
 *       title, year,
 *       poster_url, overview,  // null until enriched
 *       enriched: bool,
 *       rating,
 *       sources: [{ source_id, source_name, provider_stream_id, container_extension, added_at }]
 *     }]
 *   }
 */
router.get('/movies', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const search = (req.query.search || '').trim();
    const sourceId = req.query.sourceId ? parseInt(req.query.sourceId, 10) : null;
    const categoryId = req.query.categoryId || null;
    // Canonical TMDB genre filter — `m.genres @> ARRAY[$N]`. Requires
    // the movie to be enriched (movie_id IS NOT NULL with metadata),
    // so unenriched rows are excluded when a genre is set. The fast
    // LATERAL path doesn't apply here because it groups by provider
    // name; genre filtering routes through the slow path which can
    // JOIN movies and check the genres column.
    const genre = (req.query.genre || '').trim() || null;
    const pageSize = Math.min(PAGE_MAX, Math.max(5, parseInt(req.query.pageSize, 10) || PAGE_DEFAULT));
    const sortKey = ['recent', 'title', 'rating'].includes(req.query.sort) ? req.query.sort : 'recent';
    const cursor = decodeCursor(req.query.cursor);

    // ── CATALOG PATH (Plex/Jellyfin-style precomputed browse) ──────
    // Cross-source browse/search/sort/genre reads the compact
    // vod_catalog_movies table — ONE row per unique movie (deduped at
    // ingest time), already indexed for recent/title/rating, trigram
    // search, and genre filter. This replaces deduplicating the raw
    // 1.8M-row movie_streams on every request (which was 15ms warm but
    // 12-30s cold and timed out on search/title-sort). The
    // provider-scoped drill-downs (sourceId / categoryId) fall through
    // to the raw-table query below, where they're naturally fast
    // because they touch only one source's rows.
    //
    // The response `id` keeps the existing format ('m:<canonical>' or
    // 'ms:<representative stream id>') so /api/vod/movies/:id is
    // unchanged. Rows are unique here, so pagination is a clean keyset
    // on (sort col, dedup_key) — no HAVING, no duplicate-key risk.
    if (!sourceId && !categoryId) {
      // Cross-source browse/search reads the precomputed catalog, only titles that
      // play unless all=1 (routes/vod/catalogQuery.js).
      const p = await catalogPage('movie', userId, req.query);
      return res.json({ success: true, pageSize: p.pageSize, hasMore: p.hasMore, nextCursor: p.nextCursor, movies: p.items, hidden: p.hidden, filtered: p.filtered });
    }

    // One account's titles only for its owner (2026-11-26 review: any signed-in user could list
    // another's account by its id). The paths below filter by source_id alone.
    if (sourceId) {
      const own = await postgresService.query('SELECT 1 FROM iptv_sources WHERE id = $1 AND user_id = $2', [sourceId, userId]);
      if (!own.rows.length) return res.status(404).json({ success: false, error: 'Account not found' });
    }

    // ── SCOPED RECENT FAST PATH (single-provider drill-down) ───────
    // The Source dropdown narrows browse to one provider (sourceId, and
    // optionally a categoryId). Deduping is mostly moot within one
    // source, but GROUP-BY-ing that source's entire catalog (40k+ rows)
    // timed out on a cold cache. Instead grab just its most-recent rows
    // via idx_movie_streams_source_added and dedup those — same trick as
    // the catalog refresh, scoped to one source. Recent sort + no
    // search; search/title/rating-within-source fall to the slow path
    // below (already scoped to one source's rows).
    if (sortKey === 'recent' && !search && sourceId) {
      const fp = [sourceId];
      let catFilter = '';
      if (categoryId) { fp.push(categoryId); catFilter = `AND provider_category_id = $${fp.length}`; }
      let havingClause = '';
      let windowFrom = '';
      let shownCte = '';
      if (cursor) {
        // The window starts at the cursor: it was always the newest 120 rows, so pages after
        // those came back empty (2026-11-26 review). Ties at the boundary go by id, as the ORDER BY.
        fp.push(cursor.k, cursor.i);
        windowFrom = `AND added_at <= $${fp.length - 1}::timestamptz`;
        // A title with a copy newer than the cursor was shown on an earlier page; inside this
        // window only its older copies remain, so it came back again. "shown" is this account's
        // copies above the cursor, read once by (source_id, added_at): probing each title's copies
        // on every account (by movie_id or name) timed out at 30 s on page 3 (2026-11-26).
        const k = `$${fp.length - 1}::timestamptz`;
        shownCte = `shown AS (
          SELECT DISTINCT COALESCE('m:' || movie_id::text, 'pn:' || md5(LOWER(TRIM(provider_name)))) AS g
          FROM movie_streams WHERE source_id = $1 ${catFilter} AND added_at > ${k}
        ),`;
        havingClause = `HAVING (MAX(c.added_at), COALESCE('m:' || MIN(m.id)::text, 'ms:' || MIN(c.id)::text)) < (${k}, $${fp.length})
          AND NOT EXISTS (SELECT 1 FROM shown WHERE shown.g = COALESCE('m:' || MIN(m.id)::text, 'pn:' || md5(LOWER(TRIM(MIN(c.provider_name))))))`;
      }
      fp.push(Math.max(120, pageSize * 4)); const psIdx = fp.length;
      fp.push(pageSize + 1); const outIdx = fp.length;
      const scopedSql = `
        WITH ${shownCte} c AS (
          SELECT id, movie_id, provider_name, poster_fallback, rating, rating_fallback, added_at
          FROM movie_streams
          WHERE source_id = $1 ${catFilter} ${windowFrom}
          ORDER BY added_at DESC NULLS LAST, id DESC
          LIMIT $${psIdx}
        )
        SELECT
          COALESCE('m:' || MIN(m.id)::text, 'ms:' || MIN(c.id)::text) AS id,
          COALESCE(MIN(m.title), MIN(c.provider_name)) AS title,
          MIN(m.year) AS year,
          COALESCE(MIN(m.poster_url), MIN(c.poster_fallback)) AS poster_url,
          MAX(COALESCE(m.rating_tmdb, c.rating, c.rating_fallback)) AS rating,
          BOOL_OR(m.id IS NOT NULL) AS enriched,
          COUNT(*)::int AS source_count,
          MAX(c.added_at) AS sort_added
        FROM c LEFT JOIN movies m ON m.id = c.movie_id
        GROUP BY COALESCE('m:' || m.id::text, 'pn:' || md5(LOWER(TRIM(c.provider_name))))
        ${havingClause}
        ORDER BY MAX(c.added_at) DESC NULLS LAST,
                 COALESCE('m:' || MIN(m.id)::text, 'ms:' || MIN(c.id)::text) DESC
        LIMIT $${outIdx}
      `;
      const dataResult = await postgresService.query(scopedSql, fp);
      const hasMore = dataResult.rows.length > pageSize;
      const rows = hasMore ? dataResult.rows.slice(0, pageSize) : dataResult.rows;
      let nextCursor = null;
      if (hasMore && rows.length > 0) {
        const last = rows[rows.length - 1];
        const keyValue = last.sort_added ? new Date(last.sort_added).toISOString() : null;
        if (keyValue != null) nextCursor = encodeCursor(keyValue, last.id);
      }
      const movies = rows.map(({ sort_added, ...rest }) => rest);
      return res.json({ success: true, pageSize, hasMore, nextCursor, movies });
    }

    // ── SLOW PATH (search / category / non-recent sort) ────────────
    // Build dynamic WHERE. Same shape as before — joins, scoping,
    // filters; just no longer does COUNT(*) or runtime JSONB extract.
    //
    // Search: same UNION rewrite as /series — see comment there. A
    // plain `WHERE COALESCE(m.title, ms.provider_name) ILIKE $X`
    // can't push the predicate down to either trgm index because
    // COALESCE is an expression, so the planner falls back to a
    // Parallel Seq Scan of all 1.4M movie_streams rows.

    const params = [userId];
    let sourceClause = '';
    let catClause = '';
    let genreClause = '';
    if (sourceId) {
      params.push(sourceId);
      sourceClause = `AND ms.source_id = $${params.length}`;
    }
    if (categoryId) {
      params.push(categoryId);
      catClause = `AND ms.provider_category_id = $${params.length}`;
    }
    // Genre filter — applies via the JOIN to the canonical `movies`
    // table, so unenriched rows (no movie_id) are naturally excluded.
    // `genres @> ARRAY[$N]` hits the GIN index from migration on the
    // movies table; very fast even on 2k+ rows.
    if (genre) {
      params.push(genre);
      genreClause = `AND m.genres @> ARRAY[$${params.length}]::text[]`;
    }

    let candidatesCte = '';
    let fromTable;
    let whereClause = '';
    if (search && search.length >= 2) {
      // See /series for the rationale — same tokenization trick to
      // beat punctuation gaps in titles ("On Patrol: Live" vs
      // "on patrol live"). Each token gets its own ILIKE; the AND
      // intersection still hits the GIN trgm index.
      const tokens = search.split(/\s+/).filter((t) => t.length >= 2).slice(0, 6);
      const effectiveTokens = tokens.length ? tokens : [search];
      const titleAnds = [];
      const provAnds = [];
      effectiveTokens.forEach((tok) => {
        params.push(`%${tok}%`);
        titleAnds.push(`m.title ILIKE $${params.length}`);
        provAnds.push(`ms.provider_name ILIKE $${params.length}`);
      });
      candidatesCte = `
        WITH candidates AS (
          SELECT ms.id, ms.movie_id, ms.provider_name, ms.poster_fallback,
                 ms.source_id, ms.added_at, ms.rating, ms.rating_fallback,
                 ms.provider_category_id
          FROM movie_streams ms
          WHERE ms.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $1)
            ${sourceClause} ${catClause}
            AND ${provAnds.join(' AND ')}
          UNION
          SELECT ms.id, ms.movie_id, ms.provider_name, ms.poster_fallback,
                 ms.source_id, ms.added_at, ms.rating, ms.rating_fallback,
                 ms.provider_category_id
          FROM movie_streams ms
          JOIN movies m ON m.id = ms.movie_id
          WHERE ms.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $1)
            ${sourceClause} ${catClause}
            AND ${titleAnds.join(' AND ')}
        )
      `;
      fromTable = `candidates ms`;
    } else {
      const whereParts = [`ms.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $1)`];
      if (sourceClause) whereParts.push(sourceClause.replace(/^AND /, ''));
      if (catClause) whereParts.push(catClause.replace(/^AND /, ''));
      fromTable = `movie_streams ms`;
      whereClause = `WHERE ${whereParts.join(' AND ')}`;
    }

    const groupKey = `COALESCE('m:' || m.id::text, 'ms:' || ms.id::text)`;

    // Sort + cursor logic. Each sort mode has its own keyset shape:
    // recent  → (MAX(added_at), id) DESC
    // title   → (MIN(title), id) ASC
    // rating  → (MAX(rating), id) DESC NULLS LAST
    let orderBy, havingCursor;
    if (sortKey === 'title') {
      orderBy = `MIN(COALESCE(m.title, ms.provider_name)) ASC, ${groupKey} ASC`;
      if (cursor) {
        params.push(cursor.k); params.push(cursor.i);
        havingCursor = `(MIN(COALESCE(m.title, ms.provider_name)), ${groupKey}) > ($${params.length - 1}, $${params.length})`;
      }
    } else if (sortKey === 'rating') {
      orderBy = `MAX(COALESCE(m.rating_tmdb, ms.rating, ms.rating_fallback)) DESC NULLS LAST, ${groupKey} DESC`;
      if (cursor) {
        // The unrated phase binds only the id: an unused parameter has no type, and Postgres
        // refused the query (42P18), so paging past the last rated title gave a 500.
        if (cursor.k !== 'null') params.push(cursor.k);
        params.push(cursor.i);
        // Unrated titles come last (NULLS LAST); a row comparison with NULL is never true, so
        // they need their own phase or rating pages stopped at the last rated title (2026-11-26 review).
        havingCursor = cursor.k === 'null'
          ? `MAX(COALESCE(m.rating_tmdb, ms.rating, ms.rating_fallback)) IS NULL AND ${groupKey} < $${params.length}`
          : `((MAX(COALESCE(m.rating_tmdb, ms.rating, ms.rating_fallback)), ${groupKey}) < ($${params.length - 1}::numeric, $${params.length}) OR MAX(COALESCE(m.rating_tmdb, ms.rating, ms.rating_fallback)) IS NULL)`;
      }
    } else {
      orderBy = `MAX(ms.added_at) DESC NULLS LAST, ${groupKey} DESC`;
      if (cursor) {
        params.push(cursor.k); params.push(cursor.i);
        havingCursor = `(MAX(ms.added_at), ${groupKey}) < ($${params.length - 1}::timestamptz, $${params.length})`;
      }
    }

    // pageSize + 1 lets us know if there's another page without
    // running a separate COUNT(*) — if the over-fetch returns N+1
    // rows, we trim the last and emit a next_cursor.
    const dataSql = `
      ${candidatesCte}
      SELECT
        ${groupKey} AS id,
        COALESCE(MIN(m.title), MIN(ms.provider_name)) AS title,
        MIN(m.year) AS year,
        COALESCE(MIN(m.poster_url), MIN(ms.poster_fallback)) AS poster_url,
        MAX(COALESCE(m.rating_tmdb, ms.rating, ms.rating_fallback)) AS rating,
        BOOL_OR(m.id IS NOT NULL) AS enriched,
        COUNT(*)::int AS source_count,
        MAX(ms.added_at) AS sort_added,
        MIN(COALESCE(m.title, ms.provider_name)) AS sort_title
      FROM ${fromTable}
      ${genre ? 'JOIN' : 'LEFT JOIN'} movies m ON m.id = ms.movie_id
      ${whereClause}
      ${whereClause && genreClause ? genreClause : (genreClause ? `WHERE ${genreClause.replace(/^AND /, '')}` : '')}
      GROUP BY ${groupKey}
      ${havingCursor ? `HAVING ${havingCursor}` : ''}
      ORDER BY ${orderBy}
      LIMIT $${params.length + 1}
    `;
    const dataResult = await postgresService.query(dataSql, [...params, pageSize + 1]);

    const hasMore = dataResult.rows.length > pageSize;
    const rows = hasMore ? dataResult.rows.slice(0, pageSize) : dataResult.rows;

    let nextCursor = null;
    if (hasMore && rows.length > 0) {
      const last = rows[rows.length - 1];
      const keyValue = sortKey === 'title' ? last.sort_title
        : sortKey === 'rating' ? (last.rating != null ? String(last.rating) : 'null')
        : (last.sort_added ? new Date(last.sort_added).toISOString() : null);
      if (keyValue != null) nextCursor = encodeCursor(keyValue, last.id);
    }

    // Strip the sort_* helper columns from the response — clients
    // don't need them and they bloat the payload.
    const movies = rows.map(({ sort_added, sort_title, ...rest }) => rest);

    res.json({
      success: true,
      pageSize,
      hasMore,
      nextCursor,
      movies
    });
  } catch (error) {
    logger.error(`[VOD movies] failed: ${error.message}`);
    res.status(500).json({ success: false, error: error.message });
  }
});


module.exports = router;
