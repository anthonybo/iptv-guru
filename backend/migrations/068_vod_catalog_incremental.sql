-- Incremental VOD catalog rebuilds.
--
-- A refresh of one account used to rebuild the whole browse catalog (DELETE all +
-- INSERT all: 156k movies / 63k series, 5-12 minutes of disk churn). Now only the
-- titles the changed accounts touch are recomputed:
--   * which accounts each catalog title comes from (source_ids), to find the titles
--     an account had before it changed;
--   * an index on the grouping key of unenriched rows (md5 of the normalised provider
--     name, the 'pn:' dedup key), to find every account's copies of those titles;
--   * incremental_ready: the catalog has been fully built with source_ids at least
--     once (rows from before this migration have none, so they need one full build).
--
-- The CONCURRENTLY indexes cannot run in a transaction: apply this file with psql
-- (each statement runs on its own), not inside BEGIN/COMMIT.

ALTER TABLE vod_catalog_movies ADD COLUMN IF NOT EXISTS source_ids integer[];
ALTER TABLE vod_catalog_series ADD COLUMN IF NOT EXISTS source_ids integer[];
ALTER TABLE vod_catalog_meta ADD COLUMN IF NOT EXISTS incremental_ready boolean NOT NULL DEFAULT false;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_vod_catalog_movies_source_ids ON vod_catalog_movies USING gin (source_ids);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_vod_catalog_series_source_ids ON vod_catalog_series USING gin (source_ids);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_movie_streams_name_key
  ON movie_streams (md5(lower(trim(provider_name)))) WHERE movie_id IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_series_sources_name_key
  ON series_sources (md5(lower(trim(provider_name)))) WHERE series_id IS NULL;
