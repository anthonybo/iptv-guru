-- Migration: 058_live_events_team_art
-- Description: Team logos, colours and abbreviations from the ESPN
--              scoreboard, so the Multi-View lineup can show real team
--              marks instead of monograms. Shape:
--              {"home": {"logo", "color", "alt", "abbr"}, "away": {...}}
--              NULL for sources that carry no art (TheSportsDB, etc.);
--              the slate falls back to another source's row for the
--              same canonical game.
-- Date: 2026-10-21

ALTER TABLE live_events ADD COLUMN IF NOT EXISTS team_art JSONB;
