-- Migration: 063_epg_guide_links
-- Description: Automatic links from guide (EPG) channels to the IPTV feeds that
--   carry them, so the guide can list networks with playable feeds without a
--   hand match per channel. Built by workers/guideLinks.js after each sync.
--
-- Background (measured 2026-10-27): epg_matches held 38 hand matches, the last
--   from May; 18 of the 22 real ones pointed at channels no current account
--   has. Links are rebuilt from the current accounts on every sync instead.
--
-- method: tvg (IPTV tvg-id names the EPG channel), callsign (a local's call
--   letters in the IPTV name), name (normalized names equal, same east/west
--   feed). score orders feeds within a channel (higher first).
-- Date: 2026-10-27

CREATE TABLE IF NOT EXISTS epg_guide_links (
    user_id          INTEGER NOT NULL,
    epg_source_id    TEXT    NOT NULL,
    epg_channel_id   TEXT    NOT NULL,
    iptv_source_id   INTEGER NOT NULL,
    iptv_channel_id  TEXT    NOT NULL,
    method           TEXT    NOT NULL,
    score            REAL    NOT NULL DEFAULT 0,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, epg_source_id, epg_channel_id, iptv_source_id, iptv_channel_id)
);
CREATE INDEX IF NOT EXISTS idx_epg_guide_links_channel ON epg_guide_links (epg_source_id, epg_channel_id);
