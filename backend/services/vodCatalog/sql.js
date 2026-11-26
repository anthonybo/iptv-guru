/**
 * Catalog SQL for vodCatalogService: the per-kind table map, the playable-source
 * filter, and the full/keyed rebuild INSERT. Split out of vodCatalogService.js;
 * behaviour unchanged.
 */

const KINDS = {
  movie: {
    catalog: 'vod_catalog_movies',
    idCol: 'movie_id',
    rawTable: 'movie_streams',
    canonTable: 'movies',
    canonId: 'movie_id',
    // movie_streams carries provider rating + an added_at timestamp.
    ratingExpr: 'COALESCE(c.rating_tmdb, ms.rating, ms.rating_fallback)',
    addedAtCol: 'ms.added_at',
  },
  series: {
    catalog: 'vod_catalog_series',
    idCol: 'series_id',
    rawTable: 'series_sources',
    canonTable: 'series',
    canonId: 'series_id',
    // series_sources has NO rating / rating_fallback / added_at columns —
    // only the canonical series rating, and created_at as the recency proxy.
    ratingExpr: 'c.rating_tmdb',
    addedAtCol: 'ms.created_at',
  },
};

// Only sources that can actually serve a stream belong in a catalogue.
//
// Without this the grid listed every title the account had ever seen: 1.35M of
// this user's 1.9M movies sat on expired, failing or throttled accounts, so
// roughly seven clicks in ten ended in an upstream 404/406/401. A smaller
// catalogue that plays beats a huge one that mostly doesn't.
//
//   expired      — subscription ended. Not coming back on its own.
//   rate_limited — provider is refusing us right now.
//   failure_count >= 3 — the same threshold getAccountHealth uses for a red
//                  dot; a source that has failed three refreshes running is
//                  not serving anything.
//
// Sources with no expiry date (Stalker/M3U) are kept — they never expire.
// Nothing is deleted here; a source that recovers reappears on the next
// rebuild because the underlying movie_streams/series_sources rows are intact.
const PLAYABLE_SOURCE_SQL = `(
       s.exp_date IS NULL
    OR s.exp_date !~ '^[0-9]{1,12}$'
    OR (s.exp_date::bigint * 1000) > (EXTRACT(EPOCH FROM NOW()) * 1000)
  )
  AND COALESCE(s.last_refresh_status, '') <> 'rate_limited'
  AND COALESCE(s.failure_count, 0) < 3`;

// dedup_key collapses provider-copies of the same title: enriched rows group by
// canonical id, unenriched by normalized provider name. (movie_id is set only
// when the canonical row exists — the FK is ON DELETE SET NULL — so 'm:' keys are
// exactly the rows with an id and 'pn:' keys exactly the rows without.)
function dedupKeySql(k, alias = 'ms') {
  return `COALESCE('m:' || ${alias}.${k.canonId}::text, 'pn:' || md5(lower(trim(${alias}.provider_name))))`;
}

/**
 * The catalog INSERT. Full: every title. Keyed: only the titles whose dedup_key is in
 * $4, read through the indexes on the canonical id ($2) and the name key ($3) —
 * every account's copies of those titles, so counts and posters stay whole.
 */
function buildRefreshSql(kind, { keyed = false } = {}) {
  const k = KINDS[kind];
  const dedupKey = `COALESCE('m:' || c.id::text, 'pn:' || md5(lower(trim(ms.provider_name))))`;
  const select = `
    SELECT
      $1 AS user_id,
      ${dedupKey} AS dedup_key,
      MAX(c.id) AS canon_id,
      MIN(ms.id) AS rep_stream_id,
      COALESCE(MIN(c.title), MIN(ms.provider_name)) AS title,
      MAX(c.year) AS year,
      COALESCE(MAX(c.poster_url), MIN(ms.poster_fallback)) AS poster_url,
      MAX(${k.ratingExpr}) AS rating,
      bool_or(c.id IS NOT NULL) AS enriched,
      normalize_genres(COALESCE(MAX(c.genres), '{}'::text[])) AS genres,
      COUNT(*)::int AS source_count,
      MAX(${k.addedAtCol}) AS max_added_at,
      ARRAY_AGG(DISTINCT ms.source_id) AS source_ids
    FROM ${k.rawTable} ms
    JOIN iptv_sources s ON s.id = ms.source_id AND s.user_id = $1
      AND ${PLAYABLE_SOURCE_SQL}
    LEFT JOIN ${k.canonTable} c ON c.id = ms.${k.canonId}
    ${keyed
      // Measured (2026-10-29, source 303, 4,115 titles): this form 70 s; split into two
      // UNION ALL index lookups or one LATERAL lookup per key, slower or >240 s.
      ? `WHERE ms.${k.canonId} = ANY($2::bigint[])
         OR (ms.${k.canonId} IS NULL AND md5(lower(trim(ms.provider_name))) = ANY($3::text[]))`
      : ''}
    GROUP BY ${dedupKey}`;
  return `
    INSERT INTO ${k.catalog}
      (user_id, dedup_key, ${k.idCol}, rep_stream_id,
       title, year, poster_url, rating, enriched, genres, source_count, max_added_at, source_ids)
    ${keyed ? `SELECT * FROM (${select}) g WHERE g.dedup_key = ANY($4::text[])` : select}
  `;
}

/**
 * The titles a change to [sourceIds] can touch: the ones those accounts were in
 * (catalog.source_ids) and the ones they are in now (their raw rows).
 */
async function affectedKeys(client, userId, kind, sourceIds) {
  const k = KINDS[kind];
  const r = await client.query(
    `SELECT dedup_key FROM ${k.catalog} WHERE user_id = $1 AND source_ids && $2::int[]
     UNION
     SELECT DISTINCT ${dedupKeySql(k)} FROM ${k.rawTable} ms WHERE ms.source_id = ANY($2::int[])`,
    [userId, sourceIds]
  );
  return r.rows.map((x) => x.dedup_key);
}

module.exports = {
  KINDS,
  PLAYABLE_SOURCE_SQL,
  dedupKeySql,
  buildRefreshSql,
  affectedKeys,
};
