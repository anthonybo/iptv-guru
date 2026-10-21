-- Migration: 056_channel_names
-- Description: Distinct channel-name index so multi-view Play (search-channel)
--   stops scanning every per-account copy of every channel.
--
-- Background: iptv_channels_search held 2.94M rows on 2026-10-20 (2.30M
--   after purging orphans) but 627,378 distinct names — each channel repeats
--   once per account that carries it. search-channel ORs 12+ substring ILIKEs (team
--   words, broadcaster aliases), so with common words ("Penn", "Lions",
--   "Robert") the planner chose a parallel seq scan of the 819MB heap and
--   then sorted every match. Each fix so far raised a timeout or a cache
--   setting and held only until the table grew past it (see MISTAKES.md).
--
--   Every predicate and sort key in that query depends only on the name, so
--   it now runs against this table (one row per distinct name), and only the
--   names actually tested are expanded to their per-account rows through the
--   (user_id, name) index below. Work scales with distinct names and with
--   streams tested, not with how many accounts duplicate the catalog.
--
-- Lifecycle (application-owned, like iptv_channels_search in 033):
--   - saveChannels inserts the source's names after its transaction commits.
--   - The weekly expiredCleanup slot runs reconcileChannelNames(): adds any
--     missing name and prunes names no row carries any more. A stale name is
--     harmless meanwhile: it expands to zero rows.
--
-- Names over 2000 bytes are left out of both the table and the partial index:
--   a btree entry is capped near 2.7kB, and an oversize key would make
--   saveChannels fail. No real channel name comes close (avg 24 bytes).
--
-- MUST run non-transactionally (CREATE INDEX CONCURRENTLY) — use
--   scripts/run_migration_056.js, which also purges orphaned search rows
--   first and backfills the table.
-- Date: 2026-10-20

CREATE TABLE IF NOT EXISTS iptv_channel_names (
    user_id INTEGER NOT NULL,
    name    TEXT    NOT NULL,
    PRIMARY KEY (user_id, name)
);

-- Expansion: name -> the per-account rows carrying it.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_iptv_channels_search_user_name
  ON iptv_channels_search (user_id, name)
  WHERE octet_length(name) <= 2000;

-- (backfill runs here — see reconcileChannelNames)

-- Substring search over distinct names (ILIKE '%term%').
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_iptv_channel_names_name_trgm
  ON iptv_channel_names USING gin (name gin_trgm_ops);

ANALYZE iptv_channel_names;
ANALYZE iptv_channels_search;
