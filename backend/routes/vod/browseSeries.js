// VOD series browse list (mounted by routes/vod.js).
const express = require('express');
const router = express.Router();
const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const { requireAuth } = require('../../middleware/authMiddleware');
const vodCatalog = require('../../services/vodCatalogService');
const { PAGE_DEFAULT, PAGE_MAX, encodeCursor, decodeCursor } = require('./shared');
const { catalogPage } = require('./catalogQuery');

/**
 * GET /api/vod/series — same shape as /movies but for series_sources.
 * No episode info here; the series-detail route lazy-fetches the
 * tree on first open.
 */
router.get('/series', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const search = (req.query.search || '').trim();
    const sourceId = req.query.sourceId ? parseInt(req.query.sourceId, 10) : null;
    const categoryId = req.query.categoryId || null;
    const genre = (req.query.genre || '').trim() || null;
    const pageSize = Math.min(PAGE_MAX, Math.max(5, parseInt(req.query.pageSize, 10) || PAGE_DEFAULT));
    const sortKey = ['recent', 'title', 'rating'].includes(req.query.sort) ? req.query.sort : 'recent';
    const cursor = decodeCursor(req.query.cursor);

    // ── CATALOG PATH (Plex/Jellyfin-style precomputed browse) ──────
    // Mirror of /movies: cross-source browse/search/sort/genre reads the
    // compact vod_catalog_series table (one row per unique series,
    // deduped at ingest) instead of deduplicating raw series_sources on
    // every request. Provider-scoped drill-downs (sourceId / categoryId)
    // fall through to the raw-table query below. Response `id` keeps the
    // existing 's:<canonical>' / 'ss:<stream id>' format so
    // /api/vod/series/:id is unchanged; rows are unique here so
    // pagination is a clean keyset with no duplicate-key risk.
    if (!sourceId && !categoryId) {
      // Cross-source browse/search reads the precomputed catalog, only titles that
      // play unless all=1 (routes/vod/catalogQuery.js).
      const p = await catalogPage('series', userId, req.query);
      return res.json({ success: true, pageSize: p.pageSize, hasMore: p.hasMore, nextCursor: p.nextCursor, series: p.items, hidden: p.hidden, filtered: p.filtered });
    }

    // One account's titles only for its owner (2026-11-26 review: any signed-in user could list
    // another's account by its id). The paths below filter by source_id alone.
    if (sourceId) {
      const own = await postgresService.query('SELECT 1 FROM iptv_sources WHERE id = $1 AND user_id = $2', [sourceId, userId]);
      if (!own.rows.length) return res.status(404).json({ success: false, error: 'Account not found' });
    }

    // ── SCOPED RECENT FAST PATH (single-provider drill-down) ───────
    // Mirror of /movies: narrow to one source's most-recent rows via
    // migration-038's (source_id, updated_at DESC, id DESC) index and
    // dedup those, instead of GROUP-BY-ing the whole source.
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
        windowFrom = `AND updated_at <= $${fp.length - 1}::timestamptz`;
        // A show with a copy newer than the cursor was shown on an earlier page; inside this
        // window only its older copies remain, so it came back again. "shown" is this account's
        // copies above the cursor, read once by (source_id, updated_at): probing each show's copies
        // on every account (by series_id or name) timed out at 30 s on page 3 (2026-11-26).
        const k = `$${fp.length - 1}::timestamptz`;
        shownCte = `shown AS (
          SELECT DISTINCT COALESCE('s:' || series_id::text, 'pn:' || md5(LOWER(TRIM(provider_name)))) AS g
          FROM series_sources WHERE source_id = $1 ${catFilter} AND updated_at > ${k}
        ),`;
        havingClause = `HAVING (MAX(c.updated_at), COALESCE('s:' || MIN(sr.id)::text, 'ss:' || MIN(c.id)::text)) < (${k}, $${fp.length})
          AND NOT EXISTS (SELECT 1 FROM shown WHERE shown.g = COALESCE('s:' || MIN(sr.id)::text, 'pn:' || md5(LOWER(TRIM(MIN(c.provider_name))))))`;
      }
      fp.push(Math.max(120, pageSize * 4)); const psIdx = fp.length;
      fp.push(pageSize + 1); const outIdx = fp.length;
      const scopedSql = `
        WITH ${shownCte} c AS (
          SELECT id, series_id, provider_name, poster_fallback, updated_at
          FROM series_sources
          WHERE source_id = $1 ${catFilter} ${windowFrom}
          ORDER BY updated_at DESC NULLS LAST, id DESC
          LIMIT $${psIdx}
        )
        SELECT
          COALESCE('s:' || MIN(sr.id)::text, 'ss:' || MIN(c.id)::text) AS id,
          COALESCE(MIN(sr.title), MIN(c.provider_name)) AS title,
          MIN(sr.year) AS year,
          COALESCE(MIN(sr.poster_url), MIN(c.poster_fallback)) AS poster_url,
          MAX(sr.rating_tmdb) AS rating,
          BOOL_OR(sr.id IS NOT NULL) AS enriched,
          COUNT(*)::int AS source_count,
          MAX(c.updated_at) AS sort_updated
        FROM c LEFT JOIN series sr ON sr.id = c.series_id
        GROUP BY COALESCE('s:' || sr.id::text, 'pn:' || md5(LOWER(TRIM(c.provider_name))))
        ${havingClause}
        ORDER BY MAX(c.updated_at) DESC NULLS LAST,
                 COALESCE('s:' || MIN(sr.id)::text, 'ss:' || MIN(c.id)::text) DESC
        LIMIT $${outIdx}
      `;
      const dataResult = await postgresService.query(scopedSql, fp);
      const hasMore = dataResult.rows.length > pageSize;
      const rows = hasMore ? dataResult.rows.slice(0, pageSize) : dataResult.rows;
      let nextCursor = null;
      if (hasMore && rows.length > 0) {
        const last = rows[rows.length - 1];
        const keyValue = last.sort_updated ? new Date(last.sort_updated).toISOString() : null;
        if (keyValue != null) nextCursor = encodeCursor(keyValue, last.id);
      }
      const series = rows.map(({ sort_updated, ...rest }) => rest);
      return res.json({ success: true, pageSize, hasMore, nextCursor, series });
    }

    // ── SLOW PATH (search / category / non-recent sort) ────────────
    // The original GROUP BY query — kept as the fallback for paths
    // where the LATERAL pre-filter would lose correctness (title /
    // rating sorts need to see every row to find the global top-N).
    //
    // Search rewrite: a naive `WHERE COALESCE(sr.title, ss.provider_name)
    // ILIKE $1` defeats both trgm indexes because COALESCE is an
    // expression the planner can't push down to either underlying
    // column. EXPLAIN ANALYZE on a real query showed Parallel Seq Scan
    // over all 307k series_sources rows → 10+ second timeouts. The
    // fix is to UNION two index-friendly halves: one matches
    // ss.provider_name (uses idx_series_sources_provider_name_trgm),
    // the other joins through to series and matches sr.title (uses
    // idx_series_title_trgm). UNION dedupes so a series matching both
    // sides counts once. Search drops from timeout → ~500ms.

    const params = [userId];
    let sourceClause = '';
    let catClause = '';
    let genreClause = '';
    if (sourceId) {
      params.push(sourceId);
      sourceClause = `AND ss.source_id = $${params.length}`;
    }
    if (categoryId) {
      params.push(categoryId);
      catClause = `AND ss.provider_category_id = $${params.length}`;
    }
    // Genre filter via canonical TMDB-enriched `series.genres` column.
    // Implicitly requires the row to be enriched (joined to series),
    // so unenriched provider rows fall out of the result.
    if (genre) {
      params.push(genre);
      genreClause = `AND sr.genres @> ARRAY[$${params.length}]::text[]`;
    }

    // Build the FROM table reference + an optional WHERE that runs
    // AFTER the LEFT JOIN. They have to be separate strings: SQL
    // requires JOINs before WHERE, so we can't inline the WHERE into
    // the FROM expression for the no-search path.
    let candidatesCte = '';
    let fromTable;
    let whereClause = '';
    if (search && search.length >= 2) {
      // Tokenize on whitespace so "on patrol live" matches
      // "On Patrol: Live" (punctuation breaks a literal ILIKE
      // substring match). Each token becomes its own ILIKE that
      // can still leverage the GIN trgm index, and the AND'd
      // bitmap intersection filters to rows containing all tokens.
      // Cap at 6 tokens — anything beyond is degenerate user input
      // and would just balloon the bitmap intersection cost.
      const tokens = search.split(/\s+/).filter((t) => t.length >= 2).slice(0, 6);
      // Fall back to the whole-string match if every token is
      // ultra-short (e.g. "a b") so we don't end up with an empty
      // predicate that returns the entire catalog.
      const effectiveTokens = tokens.length ? tokens : [search];
      const titleAnds = [];
      const provAnds = [];
      effectiveTokens.forEach((tok) => {
        params.push(`%${tok}%`);
        titleAnds.push(`sr.title ILIKE $${params.length}`);
        provAnds.push(`ss.provider_name ILIKE $${params.length}`);
      });
      candidatesCte = `
        WITH candidates AS (
          SELECT ss.id, ss.series_id, ss.provider_name, ss.poster_fallback,
                 ss.source_id, ss.updated_at, ss.provider_category_id
          FROM series_sources ss
          WHERE ss.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $1)
            ${sourceClause} ${catClause}
            AND ${provAnds.join(' AND ')}
          UNION
          SELECT ss.id, ss.series_id, ss.provider_name, ss.poster_fallback,
                 ss.source_id, ss.updated_at, ss.provider_category_id
          FROM series_sources ss
          JOIN series sr ON sr.id = ss.series_id
          WHERE ss.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $1)
            ${sourceClause} ${catClause}
            AND ${titleAnds.join(' AND ')}
        )
      `;
      fromTable = `candidates ss`;
    } else {
      const whereParts = [`ss.source_id IN (SELECT id FROM iptv_sources WHERE user_id = $1)`];
      if (sourceClause) whereParts.push(sourceClause.replace(/^AND /, ''));
      if (catClause) whereParts.push(catClause.replace(/^AND /, ''));
      fromTable = `series_sources ss`;
      whereClause = `WHERE ${whereParts.join(' AND ')}`;
    }

    const groupKey = `COALESCE('s:' || sr.id::text, 'ss:' || ss.id::text)`;

    let orderBy, havingCursor;
    if (sortKey === 'title') {
      orderBy = `MIN(COALESCE(sr.title, ss.provider_name)) ASC, ${groupKey} ASC`;
      if (cursor) {
        params.push(cursor.k); params.push(cursor.i);
        havingCursor = `(MIN(COALESCE(sr.title, ss.provider_name)), ${groupKey}) > ($${params.length - 1}, $${params.length})`;
      }
    } else if (sortKey === 'rating') {
      orderBy = `MAX(sr.rating_tmdb) DESC NULLS LAST, ${groupKey} DESC`;
      if (cursor) {
        // The unrated phase binds only the id: an unused parameter has no type, and Postgres
        // refused the query (42P18), so paging past the last rated title gave a 500.
        if (cursor.k !== 'null') params.push(cursor.k);
        params.push(cursor.i);
        // Unrated titles come last (NULLS LAST); a row comparison with NULL is never true, so
        // they need their own phase or rating pages stopped at the last rated title (2026-11-26 review).
        havingCursor = cursor.k === 'null'
          ? `MAX(sr.rating_tmdb) IS NULL AND ${groupKey} < $${params.length}`
          : `((MAX(sr.rating_tmdb), ${groupKey}) < ($${params.length - 1}::numeric, $${params.length}) OR MAX(sr.rating_tmdb) IS NULL)`;
      }
    } else {
      orderBy = `MAX(ss.updated_at) DESC NULLS LAST, ${groupKey} DESC`;
      if (cursor) {
        params.push(cursor.k); params.push(cursor.i);
        havingCursor = `(MAX(ss.updated_at), ${groupKey}) < ($${params.length - 1}::timestamptz, $${params.length})`;
      }
    }

    const dataSql = `
      ${candidatesCte}
      SELECT
        ${groupKey} AS id,
        COALESCE(MIN(sr.title), MIN(ss.provider_name)) AS title,
        MIN(sr.year) AS year,
        COALESCE(MIN(sr.poster_url), MIN(ss.poster_fallback)) AS poster_url,
        MAX(sr.rating_tmdb) AS rating,
        BOOL_OR(sr.id IS NOT NULL) AS enriched,
        COUNT(*)::int AS source_count,
        MAX(ss.updated_at) AS sort_updated,
        MIN(COALESCE(sr.title, ss.provider_name)) AS sort_title
      FROM ${fromTable}
      ${genre ? 'JOIN' : 'LEFT JOIN'} series sr ON sr.id = ss.series_id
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
        : (last.sort_updated ? new Date(last.sort_updated).toISOString() : null);
      if (keyValue != null) nextCursor = encodeCursor(keyValue, last.id);
    }

    const series = rows.map(({ sort_updated, sort_title, ...rest }) => rest);

    res.json({
      success: true,
      pageSize,
      hasMore,
      nextCursor,
      series
    });
  } catch (error) {
    logger.error(`[VOD series] failed: ${error.message}`);
    res.status(500).json({ success: false, error: error.message });
  }
});


module.exports = router;
