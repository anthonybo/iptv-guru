-- Top accounts (2026-11-25).
--
-- source_stream_tests: each account's last stream test (My IPTV Sources'
-- "Test streams", or Bulk Add's account check before it was added). Until now
-- these lived only in the browser's localStorage, so a ranking on the server
-- could not see them. One row per account: the newest test wins.
CREATE TABLE IF NOT EXISTS source_stream_tests (
    source_id     integer     PRIMARY KEY REFERENCES iptv_sources(id) ON DELETE CASCADE,
    passed        integer     NOT NULL CHECK (passed >= 0),
    tested        integer     NOT NULL CHECK (tested >= 0),
    best_height   integer,              -- 1080, 720, ... of the best channel that played
    median_ms     integer,              -- median start time of the channels that played
    results       jsonb       NOT NULL DEFAULT '[]'::jsonb,
    origin        text        NOT NULL DEFAULT 'test' CHECK (origin IN ('test', 'check', 'browser')),
    tested_at     timestamptz NOT NULL DEFAULT now()
);
