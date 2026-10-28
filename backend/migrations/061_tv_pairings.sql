-- Migration: 061_tv_pairings
-- Description: Pairing a TV (Guru Home on Fire TV) with an IPTV Guru account, the way
--              Apple TV pairs: the TV shows a 6-digit code, the signed-in user enters it
--              in IPTV Guru, and the TV receives its own long-lived session. The session
--              lives in user_sessions (session_id 'tv-<id>') so the normal auth
--              middleware accepts it; revoking deletes that session.
-- Date: 2026-10-21

CREATE TABLE IF NOT EXISTS tv_pairings (
    id SERIAL PRIMARY KEY,
    pair_id VARCHAR(64) NOT NULL UNIQUE,      -- the TV's handle while it waits
    code VARCHAR(6) NOT NULL,                  -- what the user types; only while pending
    device_name TEXT,
    status VARCHAR(16) NOT NULL DEFAULT 'pending', -- pending | approved | delivered | revoked
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    token TEXT,                                -- handed to the TV once, then cleared
    session_id VARCHAR(128),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,           -- pending codes expire
    approved_at TIMESTAMPTZ,
    last_seen_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_tv_pairings_code ON tv_pairings(code) WHERE status = 'pending';
