-- What the EPG page says about a guide source, worked out by each sync (workers/epgSync.js).
ALTER TABLE epg_source_state
  ADD COLUMN IF NOT EXISTS used integer,              -- its channels that the user's accounts, matches or Guide refer to
  ADD COLUMN IF NOT EXISTS listings_until timestamptz, -- end of its last listing
  ADD COLUMN IF NOT EXISTS load_seconds integer,
  ADD COLUMN IF NOT EXISTS logos jsonb;                -- a few of its channels to show: [{ name, src, light }]

-- What was changed on the EPG page about the sources in config/epg_sources.json.
CREATE TABLE IF NOT EXISTS epg_source_choices (
  url text PRIMARY KEY,
  enabled boolean,                      -- NULL = as in the file
  removed boolean NOT NULL DEFAULT false,
  changed_at timestamptz NOT NULL DEFAULT now()
);

-- The guides on offer (config/guide_catalog.json): what each would bring, looked up once a week.
CREATE TABLE IF NOT EXISTS guide_catalog_state (
  url text PRIMARY KEY,
  channels integer,
  adds integer,                         -- channels the user's accounts carry that no guide in use has
  bytes bigint,
  error text,
  checked_at timestamptz NOT NULL DEFAULT now()
);
