-- Migration: 064_epg_guide_channels
-- Description: The guide's rows, precomputed per user by workers/guideLinks.js
--   after it rebuilds epg_guide_links: display name, category, a local's
--   state, feed count and the best few feeds. The guide page reads a few
--   hundred rows instead of re-deriving them from ~90k links (23s, measured
--   2026-10-27).
-- Date: 2026-10-27

CREATE TABLE IF NOT EXISTS epg_guide_channels (
    user_id         INTEGER NOT NULL,
    epg_source_id   TEXT    NOT NULL,
    epg_channel_id  TEXT    NOT NULL,
    name            TEXT    NOT NULL,
    category        TEXT    NOT NULL,      -- Locals | Sports | News | Entertainment | Movies | Kids
    state           TEXT,                  -- locals: two-letter state from the feeds' names
    logo            TEXT,
    station_id      TEXT,                  -- Gracenote station id from the logo URL
    feed_count      INTEGER NOT NULL,
    feeds           JSONB   NOT NULL,      -- best feeds first: [{id, sourceId, name, url, logo, sourceType, sourceName}]
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, epg_source_id, epg_channel_id)
);

-- Locals: the words of the feeds' names ("US - ABC 15 PHOENIX AZ (KNXV)"), so
-- the guide can keep a city's stations (Phoenix) rather than a whole state's
-- (Phoenix, Tucson and Yuma all say AZ).
ALTER TABLE epg_guide_channels ADD COLUMN IF NOT EXISTS places TEXT;
