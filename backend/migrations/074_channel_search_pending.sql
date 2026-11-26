-- Accounts whose iptv_channels_search rows still have to be rebuilt from their
-- channels. saveChannels adds a row in the same transaction as the channel save,
-- and services/channelSearchSync.js rebuilds queued accounts in batches once the
-- saves go quiet, then deletes their rows. Rebuilding inside each save was ~75%
-- of the save (16 s of 21 s for 32k channels, 2026-11-02).
CREATE TABLE IF NOT EXISTS channel_search_pending (
    source_id integer PRIMARY KEY REFERENCES iptv_sources(id) ON DELETE CASCADE,
    queued_at timestamptz NOT NULL DEFAULT now()
);
