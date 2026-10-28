-- Migration: 065_epg_guide_programs
-- Description: Listings for guide channels only, from 3 hours ago to 48 hours
--   ahead, refreshed by the EPG sync worker. The guide reads this instead of
--   epg_programs.
--
-- Background (measured 2026-10-27): the guide's listings query on epg_programs
--   took 16.5s cold for 3 hours (2,581 rows) and 2.1s warm for 24 hours
--   (13,514 rows, 7.5 MB of JSON): the rows are scattered through EPG Share's
--   partition and the planner considers every partition. This table holds
--   ~30k rows for the ~470 guide channels and stays in memory.
--
-- Times are timestamptz (real instants), unlike epg_programs, whose
--   `timestamp without time zone` columns hold UTC and were read 7 hours off.
-- Date: 2026-10-27

CREATE TABLE IF NOT EXISTS epg_guide_programs (
    source_id    TEXT        NOT NULL,
    channel_id   TEXT        NOT NULL,
    start_time   TIMESTAMPTZ NOT NULL,
    stop_time    TIMESTAMPTZ NOT NULL,
    title        TEXT        NOT NULL,
    sub_title    TEXT,
    episode      TEXT,
    description  TEXT,
    categories   TEXT[],
    icon         TEXT,
    is_new       BOOLEAN,
    is_live      BOOLEAN,
    is_premiere  BOOLEAN,
    PRIMARY KEY (source_id, channel_id, start_time)
);
CREATE INDEX IF NOT EXISTS idx_epg_guide_programs_time ON epg_guide_programs (start_time);

-- When the copy was last rebuilt.
CREATE TABLE IF NOT EXISTS epg_guide_programs_meta (
    id            INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    refreshed_at  TIMESTAMPTZ,
    row_count     INTEGER
);
