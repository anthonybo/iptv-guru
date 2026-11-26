-- Channels page, faceted table (2026-11-23).
--
-- channel_feed_tests: the last stream test of each account copy of a channel,
-- run from the Channels page with the IPTV page's own test (services/streamTest).
-- The page's Feed and Last test columns and its Feed health filter read this;
-- nothing is inferred.
CREATE TABLE IF NOT EXISTS channel_feed_tests (
    source_id     integer     NOT NULL REFERENCES iptv_sources(id) ON DELETE CASCADE,
    channel_id    text        NOT NULL,
    status        text        NOT NULL CHECK (status IN ('ok', 'slow', 'failed')),
    resolution    text,
    response_ms   integer,
    error         text,
    tested_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (source_id, channel_id)
);
CREATE INDEX IF NOT EXISTS channel_feed_tests_status_idx ON channel_feed_tests (status);

-- Category filter over all accounts: a category's copies in name order without
-- walking the whole (user_id, name) index.
CREATE INDEX IF NOT EXISTS idx_iptv_channels_search_user_group_name
    ON iptv_channels_search (user_id, group_title, name)
    WHERE octet_length(name) <= 2000;
