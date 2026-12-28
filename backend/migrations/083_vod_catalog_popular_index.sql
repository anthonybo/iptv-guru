-- Movies & TV (2026-11-26): "Popular" and the hand-picked rows sort by how many accounts
-- carry a title (source_count). With no index in that order, each read all of
-- vod_catalog_movies (a parallel scan of 9,187 pages, 72 MB) to keep the top 20.
-- On a live database, create these CONCURRENTLY by hand first; IF NOT EXISTS then skips.
CREATE INDEX IF NOT EXISTS idx_vod_catalog_movies_popular ON vod_catalog_movies (user_id, source_count DESC, dedup_key DESC);
CREATE INDEX IF NOT EXISTS idx_vod_catalog_series_popular ON vod_catalog_series (user_id, source_count DESC, dedup_key DESC);
