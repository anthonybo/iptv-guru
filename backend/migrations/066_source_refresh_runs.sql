-- Migration: 066_source_refresh_runs
-- Description: Source refreshes (channels, movies, TV series, or all) run as a
--   server-side job instead of a loop in the My IPTV Sources page.
--
-- Background (2026-10-27): "Refresh everything / Channels / Movies / TV Series"
--   was a browser loop calling the server once per account. Changing page hid
--   its progress, and closing the tab stopped it: a TV Series refresh did 24 of
--   196 accounts and died with its tab. The job keeps going without the page,
--   records each account's outcome here, and resumes after a server restart.
--
-- New table only (metadata-only). Run with psql or any migration runner.
-- Date: 2026-10-27

CREATE TABLE IF NOT EXISTS source_refresh_runs (
    id               SERIAL PRIMARY KEY,
    user_id          INTEGER NOT NULL,
    mode             TEXT NOT NULL,                  -- all | channels | movies | series
    scope            TEXT,                           -- what was asked for, e.g. "all accounts", "teck-tv.com"
    source_ids       INTEGER[] NOT NULL,             -- the accounts this run covers
    status           TEXT NOT NULL DEFAULT 'running', -- running | ok | partial | failed | cancelled | interrupted
    step             TEXT,
    total            INTEGER NOT NULL DEFAULT 0,
    done             INTEGER NOT NULL DEFAULT 0,
    ok               INTEGER NOT NULL DEFAULT 0,
    failed           INTEGER NOT NULL DEFAULT 0,
    rate_limited     INTEGER NOT NULL DEFAULT 0,
    skipped          INTEGER NOT NULL DEFAULT 0,
    current          JSONB,                          -- accounts in flight: [{ id, name }]
    results          JSONB NOT NULL DEFAULT '{}',    -- per account: { status, error?, ms }
    cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
    resumed_from     INTEGER,                        -- the interrupted run this one continues
    summary          TEXT,
    started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    heartbeat_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_source_refresh_runs_user ON source_refresh_runs (user_id, started_at DESC);
