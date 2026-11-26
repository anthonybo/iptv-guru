-- What a catalog rebuild is doing, for the sidebar's Catalog indicator:
--   building_mode    full | incremental, while status = 'building'
--   builder_pid      the Postgres backend running it (Cancel uses pg_cancel_backend)
--   last_mode / last_duration_ms   how the last successful rebuild went
--   last_full_ms / last_incremental_ms   expected time for the next one of each kind
ALTER TABLE vod_catalog_meta
  ADD COLUMN IF NOT EXISTS building_mode text,
  ADD COLUMN IF NOT EXISTS builder_pid integer,
  ADD COLUMN IF NOT EXISTS last_mode text,
  ADD COLUMN IF NOT EXISTS last_duration_ms integer,
  ADD COLUMN IF NOT EXISTS last_full_ms integer,
  ADD COLUMN IF NOT EXISTS last_incremental_ms integer;
