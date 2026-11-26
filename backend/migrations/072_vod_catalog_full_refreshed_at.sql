-- When the catalog was last rebuilt IN FULL. The daily safety-net rebuild (what
-- incremental rebuilds can't see: TMDB enrichment, accounts expiring, repairs) must key
-- on this: refreshed_at is also set by incremental rebuilds, so with daily refreshes the
-- safety net would never have come due.
ALTER TABLE vod_catalog_meta ADD COLUMN IF NOT EXISTS full_refreshed_at timestamptz;
