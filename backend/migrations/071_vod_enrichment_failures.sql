-- The enrichment worker remembers titles it could not match (IMDb/Cinemeta), so it
-- stops retrying the same names: failures were kept only in memory, lost on every
-- server restart, and the same unmatched rows stayed at the head of the queue.
-- The partial indexes are the worker's queue: unmatched rows not yet tried, newest
-- first. CONCURRENTLY: apply with psql, not inside a transaction.
ALTER TABLE movie_streams  ADD COLUMN IF NOT EXISTS enrich_failed_at timestamptz;
ALTER TABLE series_sources ADD COLUMN IF NOT EXISTS enrich_failed_at timestamptz;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_movie_streams_to_enrich
  ON movie_streams (id DESC) WHERE movie_id IS NULL AND enrich_failed_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_series_sources_to_enrich
  ON series_sources (id DESC) WHERE series_id IS NULL AND enrich_failed_at IS NULL;
