-- Migration: 062_epg_sync
-- Description: Background EPG sync (workers/epgSync.js) — run history the app
--   shows while a sync runs, per-source download state for conditional GETs,
--   and the programme fields the guide will show.
--
-- Background (measured 2026-10-27): the in-process 3 AM refresh ran on 2 of
--   the last 8 days (the laptop sleeps at 3 AM and node-cron never catches
--   up), took 1h41m when it did, and imported 4.07M programmes, of which EPG
--   Share's ALL_SOURCES file was 2.98M for 28,302 channels — only 1,065 of
--   them referenced by any IPTV channel's tvg_id. The worker now checks often,
--   downloads only changed files (ETag/Last-Modified → 304) and keeps only
--   programmes for channels something refers to.
--
-- All statements are metadata-only (new tables, nullable columns). Run with
--   scripts/run_migration_062.js, which sets a short lock_timeout so it never
--   queues behind a long EPG query and blocks the app.
-- Date: 2026-10-27

-- One row per sync run. The app shows the running one (heartbeat fresh) and
-- the recent history.
CREATE TABLE IF NOT EXISTS epg_sync_runs (
    id            SERIAL PRIMARY KEY,
    trigger       TEXT NOT NULL,                 -- schedule | manual
    host          TEXT,
    pid           INTEGER,
    status        TEXT NOT NULL DEFAULT 'running', -- running | ok | partial | failed | nochange
    step          TEXT,
    progress      REAL,                          -- 0..1 over the whole run
    started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    heartbeat_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at   TIMESTAMPTZ,
    summary       TEXT,
    sources       JSONB                          -- per-source outcome
);
CREATE INDEX IF NOT EXISTS idx_epg_sync_runs_started ON epg_sync_runs (started_at DESC);

-- Per source URL: what the server last sent (for If-None-Match /
-- If-Modified-Since) and what was loaded from it.
CREATE TABLE IF NOT EXISTS epg_source_state (
    url            TEXT PRIMARY KEY,
    source_id      TEXT,
    etag           TEXT,
    last_modified  TEXT,
    file_path      TEXT,
    bytes          BIGINT,
    checked_at     TIMESTAMPTZ,   -- last request to the server
    changed_at     TIMESTAMPTZ,   -- last 200 (new content)
    loaded_at      TIMESTAMPTZ,   -- last successful load into epg_programs
    wanted_hash    TEXT,          -- channel set kept at that load
    channels       INTEGER,
    programs       INTEGER,
    last_error     TEXT,
    error_at       TIMESTAMPTZ
);

-- Programme fields XMLTV carries that were dropped at ingest.
ALTER TABLE epg_programs ADD COLUMN IF NOT EXISTS sub_title   TEXT;
ALTER TABLE epg_programs ADD COLUMN IF NOT EXISTS episode     TEXT;   -- "S2 E5" or the feed's on-screen form
ALTER TABLE epg_programs ADD COLUMN IF NOT EXISTS icon        TEXT;
ALTER TABLE epg_programs ADD COLUMN IF NOT EXISTS is_new      BOOLEAN;
ALTER TABLE epg_programs ADD COLUMN IF NOT EXISTS is_live     BOOLEAN;
ALTER TABLE epg_programs ADD COLUMN IF NOT EXISTS is_premiere BOOLEAN;

-- channel_id repeats across IPTV sources (xtream_891 is MLB Network on one
-- account and a Bangladeshi channel on another), so a match needs its source.
ALTER TABLE epg_matches ADD COLUMN IF NOT EXISTS iptv_source_id INTEGER;
