-- Where the TV list server (listServer/) runs, as chosen on the TV Lists page. One for the whole app.
CREATE TABLE IF NOT EXISTS tv_server (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host text,                            -- user@address over SSH; NULL = this computer
  port integer NOT NULL DEFAULT 8090,
  enabled boolean NOT NULL DEFAULT true,
  addresses text[] NOT NULL DEFAULT '{}', -- what a TV types in, found when it was installed
  updated_at timestamptz NOT NULL DEFAULT now()
);
