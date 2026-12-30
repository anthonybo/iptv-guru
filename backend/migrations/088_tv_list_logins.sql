-- A list can have several TV logins, one for each TV or person. The one every list had moves here.
CREATE TABLE IF NOT EXISTS tv_list_logins (
  id serial PRIMARY KEY,
  list_id integer NOT NULL REFERENCES tv_lists(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',        -- whose it is, in the user's words
  username text NOT NULL UNIQUE,
  password text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used timestamptz
);
CREATE INDEX IF NOT EXISTS idx_tv_list_logins_list ON tv_list_logins (list_id);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tv_lists' AND column_name = 'username') THEN
    INSERT INTO tv_list_logins (list_id, username, password, created_at, last_used)
      SELECT id, username, password, created_at, last_used FROM tv_lists ORDER BY id;
    ALTER TABLE tv_lists DROP COLUMN username, DROP COLUMN password, DROP COLUMN last_used;
  END IF;
END $$;
