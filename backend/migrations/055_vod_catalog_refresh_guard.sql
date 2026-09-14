-- Migration: 055_vod_catalog_refresh_guard
-- Description: Stop the VOD catalog rebuild from piling up on itself.
--
--   Symptom seen repeatedly in production logs: a single
--   `INSERT INTO vod_catalog_movies ...` running for 30-40 minutes, with
--   further `INSERT INTO vod_catalog_meta ... 'building'` statements queued
--   behind it on a row lock, starving every VOD query of I/O. Killing the
--   runaway made the site fast again for a few minutes, then it came back.
--
--   Three causes, all addressed here + in services/vodCatalogService.js:
--
--   1. `status = 'building'` was written INSIDE the rebuild transaction, so
--      MVCC hid it from every other connection until COMMIT — 40 minutes
--      later. No other process could tell a rebuild was already running.
--      The `inFlight` Set that did work was per-process, so a nodemon
--      restart (or any second worker) started a rebuild on top of one whose
--      Postgres backend was still running, orphaned from the dead Node
--      process. Fixed with a session-level ADVISORY LOCK: cross-process,
--      and released automatically when the connection dies, so an orphaned
--      backend cannot keep the lock forever.
--
--   2. `isStale()` returned true whenever status = 'error', so a rebuild
--      that failed was retried on EVERY browse request — a retry storm that
--      guaranteed the next pile-up. `last_attempt_at` below gives failures
--      a cooldown.
--
--   3. The rebuild ran with `statement_timeout = 0` (unbounded), so a bad
--      plan had nothing to stop it. Now capped (see REFRESH_TIMEOUT_MS).
--
-- Date: 2026-09-13

ALTER TABLE vod_catalog_meta
  ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error      TEXT,
  -- Liveness signal for the process currently rebuilding this catalog,
  -- written on a timer from a SEPARATE pool connection (the rebuild's own
  -- connection is blocked inside a multi-minute INSERT and cannot write).
  -- When the owning process dies the timer dies with it, so a stale
  -- heartbeat is positive evidence the holder is gone.
  --
  -- This replaces an earlier "backend_start older than this process" test,
  -- which was wrong twice over: backend_start is the DATABASE's clock while
  -- the process start time is the APP's (skew breaks it on a remote DB), and
  -- "older than me" is not abandonment when a second app instance exists —
  -- it would terminate that instance's live rebuild.
  ADD COLUMN IF NOT EXISTS last_heartbeat  TIMESTAMPTZ;

-- Existing rows have never recorded an attempt. Seeding from refreshed_at
-- (rather than leaving NULL) means a catalog that is merely old gets its one
-- rebuild immediately, while one that has been sitting in 'error' does not
-- re-fire on the very first request after deploy.
UPDATE vod_catalog_meta
   SET last_attempt_at = COALESCE(refreshed_at, NOW())
 WHERE last_attempt_at IS NULL;
