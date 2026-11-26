-- Movie and show counts for accounts whose catalogs are not stored (2026-11-25).
-- services/vodCounts.js streams the provider's lists and only counts them; these
-- say when it last did and why it failed, if it did. contentStats.js keeps the
-- counted numbers instead of overwriting them with the 0 of an unstored catalog.
ALTER TABLE source_content_stats ADD COLUMN IF NOT EXISTS vod_counted_at  timestamptz;
ALTER TABLE source_content_stats ADD COLUMN IF NOT EXISTS vod_count_error text;
