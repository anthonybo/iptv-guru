-- Migration: 060_event_listings_settings
-- Description: Per-user settings for the event-listings refresher (see
--              services/eventListingsRefresher.js), set from the Multi-View
--              "Game listings" panel: how many providers to keep fresh, how
--              many accounts of each get the listings, extra category words
--              to refresh beyond sports/events, and a pause switch.
-- Date: 2026-10-21

CREATE TABLE IF NOT EXISTS event_listings_settings (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    target_providers INTEGER NOT NULL DEFAULT 4,
    accounts_per_provider INTEGER NOT NULL DEFAULT 4,
    extra_categories TEXT[] NOT NULL DEFAULT '{}',
    paused BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
