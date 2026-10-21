-- Migration: 057_epg_airing_now
-- Description: Small "what is on now / soon" copy of epg_programs, so live
--   lookups stop planning across every EPG partition.
--
-- Background: every "what is airing right now" lookup (multi-view Play's
--   EPG-first pre-pass and per-batch scoring, auto-fill, random working
--   stream) queried epg_programs directly: 7.2M rows in 207 partitions.
--   Reading was cheap; PLANNING was not. Measured 2026-10-20:
--     - EPG-first (epg_programs x partitioned iptv_channels): 30.2s planning
--       on a fresh pool connection, 0.6s warm. It held a Wild @ Oilers click
--       for 50s before its 6s statement_timeout fired.
--     - per-batch lookup: 5.1s in bind.
--   The pool drops idle connections after 30s, so most clicks were cold.
--
--   This table holds only programs overlapping [now, now + 3h]: 47,273 rows on
--   11,550 channels at the time. A background job (epgAiringNowService)
--   rebuilds it every 5 minutes; the rebuild query costs ~7s warm. Readers
--   still filter on NOW(), so a late rebuild loses rows, never shows wrong
--   ones, and the 3h window means one or two missed runs lose nothing.
--
--   start_time/stop_time stay `timestamp without time zone`, exactly as in
--   epg_programs, so `<= NOW()` comparisons mean what they meant before.
--
-- MUST run non-transactionally (CREATE INDEX CONCURRENTLY on the channel
--   search table) — use scripts/run_migration_057.js.
-- Date: 2026-10-20

CREATE TABLE IF NOT EXISTS epg_airing_now (
    channel_id  TEXT      NOT NULL,
    source_id   TEXT,
    title       TEXT,
    start_time  TIMESTAMP NOT NULL,
    stop_time   TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_epg_airing_now_channel
  ON epg_airing_now (channel_id, start_time DESC);

-- One row: when the copy was last rebuilt, so staleness can be logged.
CREATE TABLE IF NOT EXISTS epg_airing_now_meta (
    id            INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    refreshed_at  TIMESTAMPTZ,
    row_count     INTEGER,
    duration_ms   INTEGER
);

-- EPG-first joins airing programs to the user's channels by tvg_id. The
-- non-partitioned search shadow plans in milliseconds; the partitioned
-- iptv_channels it used to join is what cost the 30s.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_iptv_channels_search_user_tvg
  ON iptv_channels_search (user_id, tvg_id)
  WHERE tvg_id IS NOT NULL;
