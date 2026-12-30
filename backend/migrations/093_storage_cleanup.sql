-- The Storage page (services/storage): whether leftovers are cleaned up by themselves, and what was.
CREATE TABLE IF NOT EXISTS storage_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  auto_clean boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS storage_cleanups (
  id serial PRIMARY KEY,
  cleaned_at timestamptz NOT NULL DEFAULT now(),
  by_hand boolean NOT NULL,
  freed bigint NOT NULL,
  removed jsonb NOT NULL            -- { removed: n, empty: n, guide: n }
);
