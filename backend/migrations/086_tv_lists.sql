-- The user's own channel lists for TV apps. Each list is one Xtream login with its own channels,
-- names, order and categories, so a provider refresh or another list can't change it.
-- tv_list_channels.id is the stream_id TV apps keep as a favorite: never reused, never renumbered.
CREATE TABLE IF NOT EXISTS tv_lists (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  username text NOT NULL UNIQUE,
  password text NOT NULL,
  source_ids integer[],                 -- accounts it may play from; NULL = all of the user's
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_used timestamptz
);
CREATE INDEX IF NOT EXISTS idx_tv_lists_user ON tv_lists (user_id);

CREATE TABLE IF NOT EXISTS tv_list_channels (
  id serial PRIMARY KEY,
  list_id integer NOT NULL REFERENCES tv_lists(id) ON DELETE CASCADE,
  number integer NOT NULL,              -- the order, and what the TV shows
  name text NOT NULL,
  logo text,
  category text NOT NULL DEFAULT 'Other',
  epg_source_id text,                   -- its guide; both NULL = a placeholder guide
  epg_channel_id text,
  feeds jsonb NOT NULL DEFAULT '[]',    -- chosen by hand, tried first: [{"sourceId":1,"id":"xtream_2"}]
  only_chosen boolean NOT NULL DEFAULT false, -- never fall back to the Guide's feeds
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (list_id, number) DEFERRABLE INITIALLY DEFERRED
);
