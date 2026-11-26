-- Drop idx_iptv_channels_name: an English to_tsvector GIN on every iptv_channels
-- partition. It has 0 scans and no query uses it; channel search goes through
-- iptv_channels_search (name_tsv, 'simple' config) and the trigram index, and
-- the channels page uses idx_iptv_channels_name_trgm.
--
-- It was the most expensive part of saving an account's channels. Measured on
-- 2026-11-02 with a real 32,596-channel list in iptvguru_test: TRUNCATE + COPY
-- + GIN flush took 9.3-9.8 s with it and 3.5-3.7 s without.
--
-- Dropping a partitioned index locks iptv_channels and every partition, so run
-- it when no account is being added or refreshed. lock_timeout stops it from
-- queueing every channel read behind a running save; just run it again.
SET lock_timeout = '5s';
DROP INDEX IF EXISTS idx_iptv_channels_name;
