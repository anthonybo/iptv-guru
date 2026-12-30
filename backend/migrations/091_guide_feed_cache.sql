-- Each account's feeds that could be guide channels, as last read (workers/feedCache.js), so linking
-- the guide reads again only the accounts whose channels changed. Everything here can be read again.
-- No foreign keys: checking them would make every account save wait for the sync (as in 087).
CREATE TABLE IF NOT EXISTS epg_guide_feed_cache (
  user_id integer NOT NULL,
  iptv_source_id integer NOT NULL,
  key text NOT NULL,             -- what the account's channels looked like just before they were read
  read_at timestamptz NOT NULL,
  feeds bytea NOT NULL,          -- gzipped JSON: [[channel_id, name, tvg_id], ...]
  PRIMARY KEY (user_id, iptv_source_id)
);
ALTER TABLE epg_guide_feed_cache ALTER COLUMN feeds SET STORAGE EXTERNAL; -- compressed already
