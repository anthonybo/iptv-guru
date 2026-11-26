-- Channels per category for each account (2026-11-23). The Channels page's
-- category list counted every channel of every account on each visit: 3M rows,
-- 125 s on a loaded laptop, so it never answered. This keeps the counts per
-- account; channelSearchSync recounts an account after each save, and
-- replaceChannelGroups after event groups change.
CREATE TABLE IF NOT EXISTS iptv_source_categories (
    source_id     integer NOT NULL REFERENCES iptv_sources(id) ON DELETE CASCADE,
    category      text    NOT NULL,
    channel_count integer NOT NULL,
    PRIMARY KEY (source_id, category)
);

INSERT INTO iptv_source_categories (source_id, category, channel_count)
SELECT c.source_id, c.category, COUNT(*)
  FROM iptv_channels c
  JOIN iptv_sources s ON s.id = c.source_id
 WHERE c.category IS NOT NULL AND c.category <> ''
 GROUP BY c.source_id, c.category
ON CONFLICT (source_id, category) DO UPDATE SET channel_count = EXCLUDED.channel_count;
