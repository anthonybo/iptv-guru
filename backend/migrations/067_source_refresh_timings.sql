-- Migration: 067_source_refresh_timings
-- Description: when the current step of a source refresh run began, and how
--   long each catalog rebuild took, so the app can show elapsed time and an
--   estimate of what's left (a run showed only "1/1" for a 7-minute catalog
--   rebuild, 2026-10-27). Metadata-only.
-- Date: 2026-10-27
ALTER TABLE source_refresh_runs ADD COLUMN IF NOT EXISTS step_started_at TIMESTAMPTZ;
ALTER TABLE source_refresh_runs ADD COLUMN IF NOT EXISTS timings JSONB NOT NULL DEFAULT '{}';
