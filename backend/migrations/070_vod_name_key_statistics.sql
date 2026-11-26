-- Statistics for the VOD name key (md5 of the normalised provider name).
--
-- Postgres 15 ignores the statistics of PARTIAL expression indexes (selfuncs.c:
-- "We only consider stats for non-partial indexes"), and idx_*_name_key is partial
-- (WHERE movie_id IS NULL). So the planner used the default 0.5% selectivity:
-- 0.005 x 527k unenriched rows = 2,636 rows per key estimated, ~3 real (max 35).
-- With thousands of keys that looked bigger than the table and it scanned it all.
-- Expression statistics (PG14+) are used whatever the index. ANALYZE after creating.
CREATE STATISTICS IF NOT EXISTS movie_streams_name_key_stats ON (md5(lower(trim(provider_name)))) FROM movie_streams;
CREATE STATISTICS IF NOT EXISTS series_sources_name_key_stats ON (md5(lower(trim(provider_name)))) FROM series_sources;
