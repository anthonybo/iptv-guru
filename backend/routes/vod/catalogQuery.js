// Movies & TV browse/search over the precomputed catalog (vod_catalog_movies,
// vod_catalog_series), shared by /movies and /series. Was two copies of the
// same block in browseMovies.js and browseSeries.js.
//
// 2026-11-25: only titles that play by default. A title plays when one of its
// accounts (source_ids) passed a stream test recently (services/vodPlayable).
// `all=1` shows everything; a first search page also says how many matches
// were held back (`hidden`), so the page can offer them.
const postgresService = require('../../services/postgresService');
const vodCatalog = require('../../services/vodCatalogService');
const { workingSources } = require('../../services/vodPlayable');
const { collectionClause } = require('../../services/vodCollections');
const { PAGE_DEFAULT, PAGE_MAX, encodeCursor, decodeCursor } = require('./shared');

const KIND = {
  movie: { table: 'vod_catalog_movies', idExpr: `COALESCE('m:' || c.movie_id::text, 'ms:' || c.rep_stream_id::text)`, canon: 'movies', canonId: 'movie_id', runtime: 'x.runtime_secs' },
  series: { table: 'vod_catalog_series', idExpr: `COALESCE('s:' || c.series_id::text, 'ss:' || c.rep_stream_id::text)`, canon: 'series', canonId: 'series_id', runtime: 'NULL::int' },
};
const HIDDEN_COUNT_CAP = 2000;

/** Search tokens as ILIKE patterns: every word must appear (same as before). */
function searchClauses(search, params, where) {
  if (!search || search.length < 2) return;
  const tokens = search.split(/\s+/).filter((t) => t.length >= 2).slice(0, 6);
  (tokens.length ? tokens : [search]).forEach((tok) => {
    params.push(`%${tok}%`);
    where.push(`c.title ILIKE $${params.length}`);
  });
}

/**
 * One page of the catalog. opts: { search, genre, service, collection, yearFrom, yearTo, sort, cursor,
 * pageSize, all, extras } where extras adds backdrop, plot and runtime (for rows and billboards).
 */
async function catalogPage(kind, userId, q, { extras = false } = {}) {
  const k = KIND[kind];
  vodCatalog.ensureFresh(userId, kind); // background; never blocks
  const search = String(q.search || '').trim();
  const genre = String(q.genre || '').trim() || null;
  const service = String(q.service || '').trim() || null;
  const collection = String(q.collection || '').trim() || null;
  const yearFrom = parseInt(q.yearFrom, 10) || null;
  const yearTo = parseInt(q.yearTo, 10) || null;
  const pageSize = Math.min(PAGE_MAX, Math.max(5, parseInt(q.pageSize, 10) || PAGE_DEFAULT));
  // A search defaults to best match: titles starting with it first, then the most widely carried.
  const sortKey = ['recent', 'title', 'rating', 'popular', 'relevance', 'newest'].includes(q.sort) ? q.sort : (search.length >= 2 ? 'relevance' : 'recent');
  const cursor = decodeCursor(q.cursor);
  const working = q.all === '1' || q.all === true ? null : await workingSources(userId);

  const params = [userId];
  const where = ['c.user_id = $1'];
  searchClauses(search, params, where);
  if (genre) { params.push(genre); where.push(`c.genres @> ARRAY[$${params.length}]::text[]`); }
  if (yearFrom) { params.push(yearFrom); where.push(`c.year >= $${params.length}`); }
  if (yearTo) { params.push(yearTo); where.push(`c.year <= $${params.length}`); }
  if (service) {
    params.push(kind, service);
    where.push(`c.dedup_key IN (SELECT dedup_key FROM vod_service_titles WHERE user_id = $1 AND kind = $${params.length - 1} AND service = $${params.length})`);
  }
  if (collection) {
    // A hand-picked row (services/vodCollections.js); an unknown one matches nothing.
    where.push(collectionClause(collection, kind, params) || 'false');
  }
  const filterWhere = [...where]; // before the playable filter and the cursor: for the hidden count
  const filterParams = [...params];
  let workingIdx = null;
  if (working) { params.push(working); workingIdx = params.length; where.push(`c.source_ids && $${workingIdx}::int[]`); }

  let orderBy;
  let offset = 0;
  if (sortKey === 'relevance' && search.length >= 2) {
    // Not a keyset: "starts with" is computed, so pages go by offset (cursor { k: 'o', i: offset }).
    // Exact title first (with or without "The"), then titles starting with it (same rule), then the most carried.
    const q = search.toLowerCase();
    params.push(q, `${q}%`);
    const exact = `$${params.length - 1}`, prefix = `$${params.length}`;
    orderBy = `(lower(c.title) IN (${exact}, 'the ' || ${exact})) DESC, (lower(c.title) LIKE ${prefix} OR lower(c.title) LIKE 'the ' || ${prefix}) DESC, c.source_count DESC, c.dedup_key`;
    offset = cursor && cursor.k === 'o' ? Math.max(0, parseInt(cursor.i, 10) || 0) : 0;
  } else if (sortKey === 'newest') {
    // Newest releases (by year), then newest on the accounts. Pages by offset: a year can be
    // missing, and this sort is offered on short lists (a collection such as stand-up).
    orderBy = 'c.year DESC NULLS LAST, c.max_added_at DESC NULLS LAST, c.dedup_key DESC';
    offset = cursor && cursor.k === 'o' ? Math.max(0, parseInt(cursor.i, 10) || 0) : 0;
  } else if (sortKey === 'title') {
    orderBy = 'lower(c.title) ASC, c.dedup_key ASC';
    if (cursor) { params.push(cursor.k, cursor.i); where.push(`(lower(c.title), c.dedup_key) > ($${params.length - 1}, $${params.length})`); }
  } else if (sortKey === 'rating') {
    orderBy = 'c.rating DESC NULLS LAST, c.dedup_key DESC';
    // Unrated titles last, in a phase of their own: a row comparison with NULL is never true, so
    // pages stopped at the last rated title (2026-11-26 review: 18,464 of 38,721 shows unrated).
    if (cursor && cursor.k === 'null') { params.push(cursor.i); where.push(`c.rating IS NULL AND c.dedup_key < $${params.length}`); }
    else if (cursor) { params.push(cursor.k, cursor.i); where.push(`((c.rating, c.dedup_key) < ($${params.length - 1}::numeric, $${params.length}) OR c.rating IS NULL)`); }
  } else if (sortKey === 'popular') {
    // Carried by the most accounts: the closest thing to popularity the catalog knows.
    orderBy = 'c.source_count DESC, c.dedup_key DESC';
    if (cursor) { params.push(cursor.k, cursor.i); where.push(`(c.source_count, c.dedup_key) < ($${params.length - 1}::int, $${params.length})`); }
  } else {
    orderBy = 'c.max_added_at DESC NULLS LAST, c.dedup_key DESC';
    if (cursor) { params.push(cursor.k, cursor.i); where.push(`(c.max_added_at, c.dedup_key) < ($${params.length - 1}::timestamptz, $${params.length})`); }
  }

  params.push(pageSize + 1);
  const workingExpr = workingIdx ? `cardinality(ARRAY(SELECT unnest(c.source_ids) INTERSECT SELECT unnest($${workingIdx}::int[])))::int` : 'NULL::int';
  const extraCols = extras ? `, x.backdrop_url, left(x.overview, 320) AS overview, ${k.runtime} AS runtime_secs` : '';
  const extraJoin = extras ? `LEFT JOIN ${k.canon} x ON x.id = c.${k.canonId}` : '';
  const sql = `
    SELECT ${k.idExpr} AS id, c.dedup_key, c.title, c.year, c.poster_url, c.rating,
           c.enriched, c.genres, c.source_count, ${workingExpr} AS working, c.max_added_at AS sort_added${extraCols}
      FROM ${k.table} c ${extraJoin}
     WHERE ${where.join(' AND ')}
     ORDER BY ${orderBy}
     LIMIT $${params.length}${offset ? ` OFFSET ${offset}` : ''}`;
  const result = await postgresService.query(sql, params);
  const hasMore = result.rows.length > pageSize;
  const rows = hasMore ? result.rows.slice(0, pageSize) : result.rows;

  let nextCursor = null;
  if (hasMore && rows.length) {
    const last = rows[rows.length - 1];
    if ((sortKey === 'relevance' && search.length >= 2) || sortKey === 'newest') nextCursor = encodeCursor('o', offset + pageSize);
    const keyValue = nextCursor ? null : sortKey === 'title' ? (last.title || '').toLowerCase()
      : sortKey === 'rating' ? (last.rating != null ? String(last.rating) : 'null')
        : sortKey === 'popular' ? last.source_count
          : (last.sort_added ? new Date(last.sort_added).toISOString() : null);
    if (keyValue != null) nextCursor = encodeCursor(keyValue, last.dedup_key);
  }

  // Search, first page: how many matches only sit on accounts that don't play.
  let hidden = null;
  if (working && search && !cursor) {
    const hp = [...filterParams, working];
    const h = await postgresService.query(
      `SELECT count(*)::int AS n FROM (SELECT 1 FROM ${k.table} c WHERE ${filterWhere.join(' AND ')} AND NOT c.source_ids && $${hp.length}::int[] LIMIT ${HIDDEN_COUNT_CAP}) x`, hp);
    hidden = h.rows[0].n;
  }

  const items = rows.map(({ sort_added, dedup_key, ...rest }) => rest);
  return { pageSize, hasMore, nextCursor, items, hidden, filtered: !!working };
}

module.exports = { catalogPage, KIND };
