-- Drop indexes nothing uses (2026-11-26). Usage from pg_stat_user_indexes over the
-- database's life (never reset), and a search of every query in the code:
--
--   idx_epg_programs_title_trgm      306 MB  0 scans; no query searches epg_programs by title
--                                             (utils/epgSearch.js searches epg_airing_now)
--   idx_iptv_channels_tvg_id_lower   104 MB  9 scans; no query uses lower(tvg_id) on iptv_channels
--   idx_iptv_channels_category        65 MB  10 scans; a category filter scans its account's
--                                             partition instead
--   idx_iptv_channels_source_id       48 MB  each partition holds one account: it can't narrow
--   idx_live_events_event_id           3 MB  same column as the unique key live_events_event_id_key
--
-- Kept: idx_iptv_channels_name_trgm (3.1 GB). The Channels page's search within one
-- account or category (services/postgres/channelQueries.js, name ILIKE '%term%') uses it.
--
-- Dropping a partitioned index locks iptv_channels and every partition, so run it when no
-- account is being added or refreshed; lock_timeout stops it queueing reads behind a save.
SET lock_timeout = '5s';
DROP INDEX IF EXISTS idx_epg_programs_title_trgm;
DROP INDEX IF EXISTS idx_iptv_channels_tvg_id_lower;
DROP INDEX IF EXISTS idx_iptv_channels_category;
DROP INDEX IF EXISTS idx_iptv_channels_source_id;
DROP INDEX IF EXISTS idx_live_events_event_id;
