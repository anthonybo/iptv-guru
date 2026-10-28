-- Migration: 059_event_listings_refresh
-- Description: Per-game channels ("US (ESPN+ 282) | Old Dominion vs ...")
--              are renamed by providers every day, so a channel list a day
--              or two old cannot find today's games. The event-listings
--              refresher re-fetches only the sports/event categories of the
--              best accounts in the background; these columns record when it
--              last did so for each source and what it found, so search can
--              prefer fresh accounts and the refresher knows when to stop.
-- Date: 2026-10-21

ALTER TABLE iptv_sources ADD COLUMN IF NOT EXISTS event_refresh_at TIMESTAMPTZ;
ALTER TABLE iptv_sources ADD COLUMN IF NOT EXISTS event_refresh_status VARCHAR(32);
ALTER TABLE iptv_sources ADD COLUMN IF NOT EXISTS event_refresh_error TEXT;
ALTER TABLE iptv_sources ADD COLUMN IF NOT EXISTS event_channel_count INTEGER;
ALTER TABLE iptv_sources ADD COLUMN IF NOT EXISTS event_refresh_ms INTEGER;
-- The category names the refresher treated as event categories, so a
-- just-in-time refresh for one game can fetch only its carrier's categories.
ALTER TABLE iptv_sources ADD COLUMN IF NOT EXISTS event_categories JSONB;
