-- Copies by account and category (2026-11-26). The service rows (Netflix, Max, ...) and the
-- stand-up row read the copies in the categories a provider names after them
-- (services/vodServiceRows.js). With no index on the category, each read every copy of the
-- account (movie_streams rows average ~2 KB): the movie rebuild timed out at 4 min on every
-- attempt on 2026-11-26 (5 s the night before, with the pages in memory), and one stand-up
-- category on one account took 162 s.
-- On a live database, create these CONCURRENTLY by hand first; IF NOT EXISTS then skips.
CREATE INDEX IF NOT EXISTS idx_movie_streams_source_category ON movie_streams (source_id, provider_category_id);
CREATE INDEX IF NOT EXISTS idx_series_sources_source_category ON series_sources (source_id, provider_category_id);
